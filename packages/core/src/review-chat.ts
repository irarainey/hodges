import { createHash, randomUUID } from "node:crypto";
import type {
  AnalysisEngine,
  CachedFileReport,
  ChatDelta,
  Credentials,
  ReviewChatRequest,
  ReviewChatResult,
  ReviewChatSummary,
  ReviewChatTurn,
  ReviewedPullDetails,
  ReviewReport,
} from "./contracts";
import { isReviewChatId, usedFileContents } from "./contracts";
import { readFileChange, snapshotChange } from "./file-change";
import { isLineSelection, lineEvidence } from "./line-explanation";
import {
  isReviewInterruption,
  reviewFailureKind,
  waitForModelRetry,
} from "./model-retries";
import { fileLookup, fileSource, pullContext } from "./pull-details";
import { ReviewError, ReviewTimeoutError, reviewMetadata } from "./pull-report";
import {
  maxReviewRetries,
  parseRepository,
  RepositoryError,
  type RepositoryGrant,
  validateReviewModel,
} from "./repositories";
import type { SessionReviewSlots } from "./review-scheduler";
import type { CacheScope } from "./sqlite-store";

interface ChatContext {
  label: string;
  head?: string;
  needsContents: boolean;
  evidence: object;
  legacyFile?: { path: string; fingerprint: string; revision?: string };
}
type StoredChat = ChatContext &
  (
    | {
        report: ReviewReport;
        lineRevision?: never;
      }
    | {
        lineRevision: string;
        model?: string;
        report?: never;
      }
  ) & {
    updatedAt: number;
    turns: ReviewChatTurn[];
  };
const chatKind = (number: number) => JSON.stringify(["review-chat", number]);
const indexKind = (number: number) => JSON.stringify(["chat-history", number]);
const sha = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);

function summary(id: string, chat: StoredChat): ReviewChatSummary {
  return {
    id,
    label: chat.label,
    updatedAt: chat.updatedAt,
    lineRevision: chat.lineRevision,
    ...(sha(chat.head) &&
      chat.label === `Commit ${chat.head.slice(0, 8)}` && {
        commit: chat.head,
      }),
  };
}
function view(id: string, chat: StoredChat): ReviewChatResult {
  return {
    thread: {
      ...summary(id, chat),
      reviewSummary: chat.report?.summary ?? `Selected lines: ${chat.label}`,
      head: chat.head,
      turns: chat.turns,
    },
  };
}

function request(input: unknown): ReviewChatRequest {
  if (input && typeof input === "object" && "action" in input) {
    if (input.action === "list") return { action: "list" };
    if (input.action === "lines") {
      if (!("selection" in input) || !isLineSelection(input.selection))
        throw new RepositoryError(
          "Select a valid range in a reviewable text diff.",
        );
      return {
        action: "lines",
        selection: input.selection,
        model: validateReviewModel("model" in input ? input.model : undefined),
      };
    }
    if ("id" in input && isReviewChatId(input.id)) {
      if (input.action === "read") return { action: "read", id: input.id };
      if (
        input.action === "ask" &&
        "question" in input &&
        typeof input.question === "string" &&
        input.question.trim() &&
        input.question.length <= 2000 &&
        "expectedTurns" in input &&
        typeof input.expectedTurns === "number" &&
        Number.isSafeInteger(input.expectedTurns) &&
        input.expectedTurns >= 0
      )
        return {
          action: "ask",
          id: input.id,
          question: input.question.trim(),
          expectedTurns: input.expectedTurns,
        };
    }
  }
  throw new RepositoryError(
    "Invalid review chat request. Questions must be between 1 and 2,000 characters.",
  );
}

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
          file.report.previous ? undefined : details.headCommit,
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
    engine: Partial<Pick<AnalysisEngine, "answerReview">>,
    {
      grant,
      credentials,
      number,
      signal,
      slots,
      guidance,
    }: {
      grant: RepositoryGrant;
      credentials: Credentials;
      number: number;
      signal: AbortSignal;
      slots: SessionReviewSlots;
      guidance?: string;
    },
    input: unknown,
    onText?: (delta: ChatDelta) => void,
  ): Promise<ReviewChatResult> {
    const op = request(input);
    const url = grant.url;
    const kind = chatKind(number);
    if (op.action === "lines") {
      const { path, revision, fingerprint, side, start, end } = op.selection;
      const file = await readFileChange(
        grant,
        credentials,
        number,
        path,
        signal,
        this.store,
      );
      if (
        file.kind !== "patch" ||
        file.fingerprint !== fingerprint ||
        file.revision !== revision
      )
        throw new RepositoryError(
          "The diff has changed. Refresh the PR and select the lines again.",
        );
      const { label, evidence } = lineEvidence(file, op.selection);
      const id = createHash("sha256")
        .update(
          JSON.stringify([
            "lines",
            path,
            revision,
            fingerprint,
            side,
            start,
            end,
            op.model,
          ]),
        )
        .digest("hex");
      signal.throwIfAborted();
      const saved = this.store.get<StoredChat>(url, kind, id);
      if (saved) return view(id, saved);
      const chat: StoredChat = {
        label,
        evidence,
        lineRevision: revision,
        model: op.model,
        head: file.commits?.after,
        needsContents: false,
        updatedAt: Date.now(),
        turns: [],
      };
      this.store.set(url, kind, id, chat);
      return view(id, chat);
    }
    const ctx = await pullContext(grant, credentials, number, signal);
    if (op.action === "list") {
      // Only conversation metadata, never source, messages, or model output.
      return {
        threads: this.store
          .history<ReviewChatSummary>(url, indexKind(number))
          .map((row) => row.value)
          .filter((thread) => this.store.has(url, kind, thread.id))
          .map((thread) => {
            if (thread.commit || !/^Commit [a-f0-9]{8}$/i.test(thread.label))
              return thread;
            // Older indexes have only the abbreviated label.
            const commit = this.store.get<StoredChat>(
              url,
              kind,
              thread.id,
            )?.head;
            return sha(commit) ? { ...thread, commit } : thread;
          }),
      };
    }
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
      if (!sha(witness))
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
    if (op.action === "read") return view(op.id, chat);
    if (
      chat.lineRevision &&
      (await fileSource(ctx)).revision !== chat.lineRevision
    )
      throw new RepositoryError(
        "The PR changed. Select lines from the current diff to ask a new question.",
      );
    if (!engine.answerReview)
      throw new RepositoryError("Review chat is unavailable.");
    const answerReview = engine.answerReview.bind(engine);
    const key = JSON.stringify([url, number, op.id]);
    if (this.pending.has(key) || op.expectedTurns !== chat.turns.length)
      throw new RepositoryError(
        "This conversation changed or is awaiting a reply. Reopen it before sending again.",
      );
    this.pending.add(key);
    try {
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
      for (let attempt = 0; ; attempt++) {
        let active = true;
        try {
          answer = await slots.run(signal, () =>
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
          if (attempt === maxReviewRetries) {
            if (failure === "timeout")
              throw new ReviewTimeoutError(
                "Hodges timed out after four attempts. Try sending your question again.",
              );
            throw new ReviewError(
              "Hodges couldn't finish the reply after four attempts. Check your connection and try again.",
            );
          }
          onText?.(null);
          await waitForModelRetry(attempt, signal);
        } finally {
          active = false;
        }
      }
      signal.throwIfAborted();
      return this.store.transaction(() => {
        if (
          this.store.get<StoredChat>(url, kind, op.id)?.turns.length !==
          op.expectedTurns
        )
          throw new RepositoryError(
            "This conversation changed. Reopen it before sending again.",
          );
        chat.turns.push({ question: op.question, answer: answer.trim() });
        chat.updatedAt = Date.now();
        this.store.set(url, kind, op.id, chat);
        this.store.set(url, indexKind(number), op.id, summary(op.id, chat));
        return view(op.id, chat);
      });
    } finally {
      this.pending.delete(key);
    }
  }
}
