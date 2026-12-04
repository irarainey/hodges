import { createHash, randomUUID } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { AnalysisEngine } from "../contracts/analysis-engine";
import type { ChatDelta, ReviewChatResult } from "../contracts/chat";
import {
  type CachedFileReport,
  type ReviewedPullDetails,
  type ReviewReport,
  usedFileContents,
} from "../contracts/reports";
import { snapshotChange } from "../diff/snapshot-change";
import { recordHandledException } from "../observability/host-diagnostics";
import { fileLookup } from "../pulls/changed-files";
import { pullContext } from "../pulls/context";
import { fileSource } from "../pulls/revision";
import { parseRepository, type RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import {
  isReviewInterruption,
  ModelRetryBudget,
  reviewFailureKind,
  waitForModelRetry,
} from "../review/models/retries";
import {
  ReviewError,
  ReviewTimeoutError,
  reviewMetadata,
} from "../review/reports/parse";
import {
  type ChatContext,
  chatKind,
  indexKind,
  type StoredChat,
  view,
} from "./conversation";
import {
  type ChatModelHost,
  deleteArchive,
  listConversations,
  rememberConversation,
  restartConversation,
  saveReply,
} from "./conversation-history";
import { openLineThread } from "./line-thread";
import { request } from "./request";

export class ReviewChats {
  private readonly pending = new Set<string>();
  constructor(private readonly store: CacheScope) {}

  capture<T extends ReviewReport>(
    url: string,
    number: number,
    report: T,
    context: ChatContext,
    reuse?: { identity: unknown },
  ): T {
    let id: string;
    if (reuse) {
      const { chatId, previous, ...assessment } = report;
      // Revalidating the same patch on another head preserves its conversation.
      if ("reviewedHead" in assessment) delete assessment.reviewedHead;
      id =
        chatId ??
        createHash("sha256")
          .update(JSON.stringify([context.label, reuse.identity, assessment]))
          .digest("hex");
      if (this.store.has(url, chatKind(number), id))
        return chatId ? report : { ...report, chatId: id };
      this.store.delete(url, indexKind(number), id);
    } else id = randomUUID();
    this.store.set<StoredChat>(url, chatKind(number), id, {
      ...context,
      report,
      updatedAt: Date.now(),
      turns: [],
    });
    return { ...report, chatId: id };
  }

  withDiscussion(
    url: string,
    number: number,
    file: CachedFileReport,
  ): CachedFileReport {
    const id = file.report.chatId;
    return id &&
      this.store.has(url, indexKind(number), id) &&
      this.store.has(url, chatKind(number), id)
      ? { ...file, discussed: true }
      : file;
  }

  // Older reviews had no conversation identity or immutable source snapshot.
  // Use only their saved assessment unless we can verify the exact file diff.
  restore(url: string, number: number, details: ReviewedPullDetails) {
    const cached = details.cached;
    if (!cached) return;
    const bind = <T extends ReviewReport>(
      report: T,
      label: string,
      identity: unknown,
      head?: string,
      legacyFile?: ChatContext["legacyFile"],
    ) => {
      const { previous } = report;
      return this.capture(
        url,
        number,
        report,
        {
          label,
          head,
          legacyFile,
          needsContents:
            label.startsWith("Commit ") ||
            !!report.coverage?.contextualFiles ||
            (!!report.findings && usedFileContents(report)),
          evidence: {
            savedReviewOnly: true,
            ...(!previous && { pr: reviewMetadata(details) }),
            ...(label === "PR review" &&
              !previous && {
                savedFileReviews: cached.files
                  .filter(
                    (file) =>
                      !file.report.previous &&
                      (!usedFileContents(file.report) ||
                        report.coverage?.contextualFiles),
                  )
                  .slice(0, 12)
                  .map((file) => ({
                    path: file.path.slice(0, 256),
                    risk: file.report.level,
                    summary: file.report.summary.slice(0, 500),
                  })),
              }),
          },
        },
        { identity },
      );
    };
    if (cached.pull)
      cached.pull = bind(
        cached.pull,
        "PR review",
        cached.outdatedHead ?? details.headCommit ?? details.revision,
        cached.outdatedHead ?? details.headCommit,
      );
    cached.files = cached.files.map((file) =>
      this.withDiscussion(url, number, {
        ...file,
        report: bind(
          file.report,
          `File: ${file.path}`,
          file.fingerprint,
          file.report.reviewedHead ??
            (file.report.previous ? undefined : details.headCommit),
          {
            path: file.path,
            fingerprint: file.fingerprint,
            revision: details.revision,
          },
        ),
      }),
    );
    cached.commitHistory = cached.commitHistory?.map((entry) => ({
      ...entry,
      report: bind(
        entry.report,
        `Commit ${entry.id.slice(0, 8)}`,
        [entry.id, entry.reviewedAt],
        entry.id,
      ),
    }));
    cached.commits = cached.commits?.map((entry) => {
      if (!entry.report) return entry;
      const audit = cached.commitHistory?.find((item) => item.id === entry.id);
      return {
        id: entry.id,
        report: bind(
          entry.report,
          `Commit ${entry.id.slice(0, 8)}`,
          [entry.id, audit?.reviewedAt],
          entry.id,
        ),
      };
    });
  }

  async request(
    engine: Partial<Pick<AnalysisEngine, "answerReview" | "titleConversation">>,
    host: ChatModelHost & {
      grant: RepositoryGrant;
      number: number;
      signal: AbortSignal;
      guidance?: string;
    },
    input: unknown,
    onText?: (delta: ChatDelta) => void,
  ): Promise<ReviewChatResult> {
    const { grant, credentials, number, signal, slots, guidance } = host;
    const op = request(input);
    const url = grant.url;
    const kind = chatKind(number);
    if (op.action === "lines") {
      const result = await openLineThread(
        this.store,
        grant,
        credentials,
        number,
        signal,
        op,
      );
      signal.throwIfAborted();
      return rememberConversation(this.store, url, number, result);
    }
    const ctx = await pullContext(grant, credentials, number, signal);
    if (op.action === "list") return listConversations(this.store, url, number);
    const chat = this.store.get<StoredChat>(url, kind, op.id);
    if (!chat)
      throw new RepositoryError(
        "This review conversation is no longer available.",
      );
    if (!ctx.github || chat.needsContents) {
      const current = ctx.pr[ctx.github ? "head" : "lastMergeSourceCommit"];
      const witness =
        chat.head ??
        (current && typeof current === "object"
          ? Reflect.get(current, ctx.github ? "sha" : "commitId")
          : undefined);
      if (!isGitObjectId(witness))
        throw new RepositoryError(
          "Cannot verify read access to the reviewed commit.",
        );
      const commitUrl = ctx.github
        ? new URL(`${parseRepository(url).endpoint}/git/commits/${witness}`)
        : new URL(`commits/${witness}`, ctx.root);
      if (!ctx.github) commitUrl.searchParams.set("api-version", "7.1");
      const { data } = await ctx.get(commitUrl);
      if (
        !data ||
        typeof data !== "object" ||
        Reflect.get(data, ctx.github ? "sha" : "commitId") !== witness
      )
        throw new RepositoryError(
          "Cannot verify read access to the reviewed commit.",
        );
    }
    signal.throwIfAborted();
    if (op.action === "read")
      return rememberConversation(this.store, url, number, view(op.id, chat));
    if (op.action === "deleteArchive")
      return deleteArchive(this.store, url, number, op.id);
    if (chat.archived)
      throw new RepositoryError("Archived conversations are read-only.");
    if (
      chat.lineRevision &&
      (await fileSource(ctx)).revision !== chat.lineRevision
    )
      throw new RepositoryError(
        "The PR changed. Select lines from the current diff to ask a new question.",
      );
    const key = JSON.stringify([url, number, op.id]);
    if (
      this.pending.has(key) ||
      (op.expectedUpdatedAt !== undefined &&
        op.expectedUpdatedAt !== chat.updatedAt) ||
      (op.action === "ask" && op.expectedTurns !== chat.turns.length)
    )
      throw new RepositoryError(
        "This conversation changed or is awaiting a reply. Reopen it before sending again.",
      );
    signal.throwIfAborted();
    if (op.action === "restart")
      return restartConversation(
        this.store,
        url,
        number,
        op.id,
        chat,
        host,
        engine.titleConversation?.bind(engine),
      );
    this.pending.add(key);
    try {
      if (!engine.answerReview)
        throw new RepositoryError("Review chat is unavailable.");
      const answerReview = engine.answerReview.bind(engine);
      if (chat.legacyFile && !chat.turns.length) {
        const lookup = await fileLookup(
          grant,
          credentials,
          number,
          chat.legacyFile.path,
          signal,
          true,
        );
        // A removed/changed path is not a source for the older discussion.
        if (
          lookup.revision &&
          lookup.revision === chat.legacyFile.revision &&
          lookup.stamp
        ) {
          const entry = await lookup.locate();
          const { completePatch: _full, ...change } = await snapshotChange(
            { ctx: lookup.ctx, entry, revision: lookup.revision },
            signal,
            chat.needsContents,
          );
          if (
            change.kind === "patch" &&
            change.fingerprint === chat.legacyFile.fingerprint
          ) {
            await lookup.verify();
            const { extra: _extra, ...excerpt } = change;
            chat.evidence = { ...chat.evidence, verifiedChange: excerpt };
          }
        }
      }
      const input = {
        evidence: {
          prNumber: number,
          scope: chat.label,
          reviewedHead: chat.head,
          report: chat.report,
          context: chat.evidence,
        },
        recentTurns: chat.turns.slice(-6),
        question: op.question,
      };
      let answer: string;
      const budget = new ModelRetryBudget();
      for (;;) {
        let active = true;
        try {
          answer = await slots.run(signal, () =>
            budget.run(() =>
              answerReview(
                credentials,
                input,
                signal,
                chat.report ? chat.report.model : chat.model,
                onText &&
                  ((delta) => {
                    if (active && !signal.aborted) onText(delta);
                  }),
                guidance,
              ),
            ),
          );
          signal.throwIfAborted();
          if (!answer.trim() || answer.length > 4000)
            throw new ReviewError("The model returned an invalid chat answer.");
          break;
        } catch (error) {
          active = false;
          signal.throwIfAborted();
          const failure = reviewFailureKind(error);
          if (isReviewInterruption(error) || failure === "permanent")
            throw error;
          recordHandledException("chat-retry", error);
          if (!budget.takeRetry()) {
            if (failure === "timeout")
              throw new ReviewTimeoutError(
                "Hodges timed out after four attempts. Try sending your question again.",
              );
            throw new ReviewError(
              "Hodges couldn't finish the reply after four attempts. Check your connection and try again.",
            );
          }
          onText?.(null);
          await waitForModelRetry(budget.used - 1, signal);
        } finally {
          active = false;
        }
      }
      signal.throwIfAborted();
      return saveReply(this.store, url, number, op.id, chat, {
        question: op.question,
        answer: answer.trim(),
      });
    } finally {
      this.pending.delete(key);
    }
  }
}
