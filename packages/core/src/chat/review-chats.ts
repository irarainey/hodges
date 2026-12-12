import type { CacheScope } from "../cache/sqlite-store";
import type { AnalysisEngine } from "../contracts/analysis-engine";
import {
  type ChatDelta,
  needsFileConversationTitle,
  type ReviewChatResult,
} from "../contracts/chat";
import type {
  CachedFileReport,
  ReviewedPullDetails,
  ReviewReport,
} from "../contracts/reports";
import { snapshotChange } from "../diff/snapshot-change";
import { trackWork } from "../observability/activity-log";
import { recordHandledException } from "../observability/host-diagnostics";
import { fileLookup } from "../pulls/changed-files";
import { pullContext } from "../pulls/context";
import { fileSource } from "../pulls/revision";
import type { RepositoryGrant } from "../repository/address";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
import {
  isReviewInterruption,
  ModelRetryBudget,
  reviewFailureKind,
  waitForModelRetry,
} from "../review/models/retries";
import { ReviewError, ReviewTimeoutError } from "../review/reports/parse";
import {
  type ChatContext,
  chatKind,
  indexKind,
  type StoredChat,
  view,
} from "./conversation";
import {
  type ChatModelHost,
  chooseResume,
  deleteArchive,
  listConversations,
  rememberConversation,
  restartConversation,
  saveReply,
  updateConversationTitle,
} from "./conversation-history";
import { confirmGithubLineAccess, openLineThread } from "./line-thread";
import { request } from "./request";
import { captureReviewChat, restoreReviewChats } from "./review-contexts";

export class ReviewChats {
  private readonly pending = new Set<string>();
  private readonly pendingTitles = new Set<string>();
  constructor(private readonly store: CacheScope) {}

  capture<T extends ReviewReport>(
    url: string,
    number: number,
    report: T,
    context: ChatContext,
    reuse?: { identity: unknown },
  ): T {
    return captureReviewChat(this.store, url, number, report, context, reuse);
  }

  withDiscussion(
    url: string,
    number: number,
    { discussed: _, ...file }: CachedFileReport,
  ): CachedFileReport {
    const id = file.report.chatId;
    if (!id) return file;
    // Saving the file report can evict the transcript captured just before it.
    if (!this.store.has(url, chatKind(number), id)) {
      const { chatId: _, ...report } = file.report;
      return { ...file, report };
    }
    return this.store.has(url, indexKind(number), id)
      ? { ...file, discussed: true }
      : file;
  }

  restore(url: string, number: number, details: ReviewedPullDetails) {
    restoreReviewChats(this.store, url, number, details);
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
    let op = request(input);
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
    let checkedCurrentCommit = false;
    if (op.action === "list" || op.action === "resume") {
      if (ctx.gitlab) {
        await confirmCommitRead(ctx, ctx.root, ctx.pr.sha);
        checkedCurrentCommit = true;
      }
      signal.throwIfAborted();
      if (op.action === "list")
        return listConversations(this.store, url, number);
      const target = chooseResume(this.store, url, number, op);
      if ("list" in target) return target.list;
      op = { action: "read", id: target.id };
    }
    const chat = this.store.get<StoredChat>(url, kind, op.id);
    if (!chat)
      throw new RepositoryError(
        "This review conversation is no longer available.",
      );
    if (ctx.github && chat.lineRevision) {
      await confirmGithubLineAccess(ctx, chat);
    } else if (!ctx.github || chat.needsContents) {
      const current = ctx.pr[ctx.github ? "head" : "lastMergeSourceCommit"];
      const currentHead = ctx.gitlab
        ? ctx.pr.sha
        : current && typeof current === "object"
          ? Reflect.get(current, ctx.github ? "sha" : "commitId")
          : undefined;
      const witness = chat.head ?? currentHead;
      if (!checkedCurrentCommit || witness !== ctx.pr.sha)
        await confirmCommitRead(ctx, ctx.root, witness);
    }
    signal.throwIfAborted();
    if (op.action === "read")
      return rememberConversation(this.store, url, number, view(op.id, chat));
    if (op.action === "deleteArchive")
      return deleteArchive(this.store, url, number, op.id);
    if (op.action === "nameFile") {
      if (
        chat.updatedAt !== op.expectedUpdatedAt ||
        !needsFileConversationTitle(chat)
      )
        return {};
      const key = JSON.stringify([url, number, op.id, chat.updatedAt]);
      if (this.pendingTitles.has(key)) return {};
      const generate = engine.titleConversation?.bind(engine);
      if (!generate)
        throw new RepositoryError("Conversation titles are unavailable.");
      const id = op.id;
      this.pendingTitles.add(key);
      try {
        return await trackWork(
          host.activity,
          "nameFileConversation",
          signal,
          () =>
            updateConversationTitle(
              this.store,
              url,
              number,
              id,
              chat,
              host,
              generate,
            ),
        );
      } finally {
        this.pendingTitles.delete(key);
      }
    }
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
          this.store,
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
          await waitForModelRetry(budget.used - 1, signal, error);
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
