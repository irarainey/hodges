import type { BranchTarget } from "../branches/refs";
import type { CacheScope } from "../cache/sqlite-store";
import type { AnalysisEngine } from "../contracts/analysis-engine";
import {
  type ChatDelta,
  needsConversationTitle,
  type ReviewChatResult,
} from "../contracts/chat";
import type {
  CachedFileReport,
  ReviewedPullDetails,
  ReviewReport,
} from "../contracts/reports";
import type { ReviewGuidance } from "../contracts/review-options";
import { trackWork } from "../observability/activity-log";
import { recordHandledException } from "../observability/host-diagnostics";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import {
  isReviewInterruption,
  ModelRetryBudget,
  reviewFailureKind,
  waitForModelRetry,
} from "../review/models/retries";
import { ReviewError, ReviewTimeoutError } from "../review/reports/parse";
import { branchChatAccess } from "./branch-access";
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
  deleteHistory,
  listConversations,
  rememberConversation,
  restartConversation,
  saveReply,
  updateConversationTitle,
} from "./conversation-history";
import { openLineThread } from "./line-thread";
import { pullChatAccess } from "./pull-access";
import { request } from "./request";
import { captureReviewChat, restoreReviewChats } from "./review-contexts";

export { reviewChatTarget } from "./request";

export class ReviewChats {
  private readonly pending = new Set<string>();
  private readonly pendingTitles = new Set<string>();
  constructor(private readonly store: CacheScope) {}

  capture<T extends ReviewReport>(
    url: string,
    subject: number | string,
    report: T,
    context: ChatContext,
    reuse?: { identity: unknown },
  ): T {
    return captureReviewChat(this.store, url, subject, report, context, reuse);
  }

  withDiscussion(
    url: string,
    subject: number | string,
    { discussed: _, ...file }: CachedFileReport,
  ): CachedFileReport {
    const id = file.report.chatId;
    if (!id) return file;
    // Saving the file report can evict the transcript captured just before it.
    if (!this.store.has(url, chatKind(subject), id)) {
      const { chatId: _, ...report } = file.report;
      return { ...file, report };
    }
    return this.store.has(url, indexKind(subject), id)
      ? { ...file, discussed: true }
      : file;
  }

  restore(url: string, number: number, details: ReviewedPullDetails) {
    restoreReviewChats(this.store, url, number, details);
  }

  async request(
    engine: Partial<Pick<AnalysisEngine, "answerReview" | "titleConversation">>,
    host: ChatModelHost &
      ({ number: number } | { branch: string }) & {
        grant: RepositoryGrant;
        signal: AbortSignal;
        guidance?: ReviewGuidance;
        targetBranch?: BranchTarget;
      },
    input: unknown,
    onText?: (delta: ChatDelta) => void,
  ): Promise<ReviewChatResult> {
    const { grant, credentials, signal, slots, guidance } = host;
    const subject = "branch" in host ? host.branch : host.number;
    let op = request(input);
    const url = grant.url;
    if (op.action === "deleteArchive" || op.action === "deleteHistory") {
      signal.throwIfAborted();
      if (this.pending.has(JSON.stringify([url, subject, op.id])))
        throw new RepositoryError(
          "Wait for the pending reply before deleting this conversation.",
        );
      return deleteHistory(this.store, url, subject, op);
    }
    const kind = chatKind(subject);
    const forBranch = (name: string) =>
      branchChatAccess(
        this.store,
        grant,
        credentials,
        name,
        signal,
        host.targetBranch,
      );
    if (op.action === "lines") {
      const result =
        typeof subject === "string"
          ? await (await forBranch(subject)).lines(op)
          : await openLineThread(
              this.store,
              grant,
              credentials,
              subject,
              signal,
              op,
            );
      signal.throwIfAborted();
      return rememberConversation(this.store, url, subject, result);
    }
    const access =
      typeof subject === "string"
        ? await forBranch(subject)
        : await pullChatAccess(
            this.store,
            grant,
            credentials,
            subject,
            signal,
            op.action === "list" || op.action === "resume",
          );
    if (op.action === "list" || op.action === "resume") {
      signal.throwIfAborted();
      const target =
        op.action === "list"
          ? { list: listConversations(this.store, url, subject) }
          : chooseResume(this.store, url, subject, op);
      if ("list" in target)
        return "list" in access ? access.list(target.list) : target.list;
      op = { action: "read", id: target.id };
    }
    const chat = this.store.get<StoredChat>(url, kind, op.id);
    if (!chat)
      throw new RepositoryError(
        "This review conversation is no longer available.",
      );
    await access.check(chat);
    signal.throwIfAborted();
    if (op.action === "read")
      return rememberConversation(this.store, url, subject, view(op.id, chat));
    if (op.action === "nameConversation") {
      if (
        chat.updatedAt !== op.expectedUpdatedAt ||
        !needsConversationTitle(chat)
      )
        return {};
      const key = JSON.stringify([url, subject, op.id, chat.updatedAt]);
      if (this.pendingTitles.has(key)) return {};
      const generate = engine.titleConversation?.bind(engine);
      if (!generate)
        throw new RepositoryError("Conversation titles are unavailable.");
      const id = op.id;
      this.pendingTitles.add(key);
      try {
        return await trackWork(host.activity, "nameConversation", signal, () =>
          updateConversationTitle(
            this.store,
            url,
            subject,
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
    await access.writable(chat);
    const key = JSON.stringify([url, subject, op.id]);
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
        subject,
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
      if ("hydrate" in access) await access.hydrate(chat);
      const input = {
        evidence: {
          ...(typeof subject === "number"
            ? { prNumber: subject }
            : { branch: subject }),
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
      if ("confirm" in access) await access.confirm();
      signal.throwIfAborted();
      return saveReply(this.store, url, subject, op.id, chat, {
        question: op.question,
        answer: answer.trim(),
      });
    } finally {
      this.pending.delete(key);
    }
  }
}
