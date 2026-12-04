import { randomUUID } from "node:crypto";
import type { activityLog } from "@workspace/core/activity-log";
import {
  type AnalysisEngine,
  reviewConcurrency,
} from "@workspace/core/contracts";
import {
  chatRequestTimeoutMs,
  RepositoryError,
  reviewRequestTimeout,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import { validatedConcurrency } from "@workspace/core/review-scheduler";
import { summariseSelection } from "@workspace/core/review-selection";
import { channels } from "../ipc/channels";
import {
  type DesktopRequests,
  isRequestId,
  type RegisterRepositoryHandler,
} from "../ipc/requests";
import type { RepositorySession } from "../repository/session";

export type ReviewEngine = Pick<
  AnalysisEngine,
  "summariseFile" | "summarisePull"
> &
  Partial<
    Pick<
      AnalysisEngine,
      "answerReview" | "titleConversation" | "checkDescription"
    >
  >;

export function registerReviewHandlers(
  handleRepository: RegisterRepositoryHandler,
  {
    savedRepository,
    reviewGuidance,
    slots,
    prepared,
    reviews,
    reviewChats,
  }: RepositorySession,
  engine: ReviewEngine,
  requests: DesktopRequests,
  activity?: ReturnType<typeof activityLog>,
) {
  const reviewBusy = () =>
    requests.connectionTest || requests.activeReviews.size >= reviewConcurrency;
  handleRepository(
    channels.reviewChat,
    "Could not load review chat. Check your connection and try again.",
    async (input, sendProgress) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("number" in input) ||
        !("request" in input)
      )
        throw new RepositoryError("Invalid review chat request.");
      const number = validatePullNumber(input.number);
      const request = input.request;
      const action =
        request &&
        typeof request === "object" &&
        "action" in request &&
        request.action;
      const ask = action === "ask";
      const streamId = "streamId" in input ? input.streamId : undefined;
      if (streamId !== undefined && (!ask || !isRequestId(streamId)))
        throw new RepositoryError("Invalid chat stream ID.");
      if (ask && reviewBusy())
        throw new RepositoryError(
          "The review cannot start while the model is busy. Try again shortly.",
        );
      const id = ask ? randomUUID() : undefined;
      requests.chatReads ??= new AbortController();
      const controller = id ? new AbortController() : requests.chatReads;
      const timeout = AbortSignal.timeout(ask ? chatRequestTimeoutMs : 90_000);
      if (id) requests.activeReviews.set(id, controller);
      try {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const signal = AbortSignal.any([lifetime, controller.signal, timeout]);
        signal.throwIfAborted();
        const result = await reviewChats().request(
          engine,
          {
            guidance: reviewGuidance(),
            grant,
            credentials,
            number,
            signal,
            slots,
            activity,
            runTitleJob: async (work) => {
              if (reviewBusy())
                throw new RepositoryError("No slot for a conversation title.");
              const jobId = randomUUID();
              const job = new AbortController();
              requests.activeReviews.set(jobId, job);
              try {
                await work(
                  AbortSignal.any([
                    lifetime,
                    job.signal,
                    AbortSignal.timeout(90_000),
                  ]),
                );
              } finally {
                requests.activeReviews.delete(jobId);
              }
            },
          },
          request,
          streamId ? (delta) => sendProgress(streamId, delta) : undefined,
        );
        signal.throwIfAborted();
        return result;
      } finally {
        if (id) requests.activeReviews.delete(id);
      }
    },
  );
  handleRepository(
    channels.summarisePull,
    "Could not generate the review. Retry or check your account connection.",
    async (input, sendProgress) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("number" in input) ||
        !("id" in input) ||
        !isRequestId(input.id)
      )
        throw new RepositoryError("Invalid review request.");
      const id = input.id;
      if (reviewBusy() || requests.activeReviews.has(id))
        throw new RepositoryError(
          "The review cannot start while the model is busy. Try again shortly.",
        );
      const number = validatePullNumber(input.number);
      const controller = new AbortController();
      requests.activeReviews.set(id, controller);
      try {
        const overviewOnly =
          "overviewOnly" in input ? input.overviewOnly : undefined;
        if (overviewOnly !== undefined && overviewOnly !== true)
          throw new RepositoryError("Invalid overview-only review request.");
        const resumeDescription =
          "resumeDescription" in input ? input.resumeDescription : undefined;
        if (
          resumeDescription !== undefined &&
          typeof resumeDescription !== "string"
        )
          throw new RepositoryError(
            "Invalid title and description check request.",
          );
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const model = validateReviewModelProfile(
          "model" in input ? input.model : undefined,
        );
        const signal = AbortSignal.any([
          lifetime,
          controller.signal,
          AbortSignal.timeout(reviewRequestTimeout(model, "file" in input)),
        ]);
        const report = await summariseSelection(engine, {
          guidance: reviewGuidance(),
          grant,
          credentials,
          number,
          signal,
          selection: "file" in input ? input.file : undefined,
          commit: "commit" in input ? input.commit : undefined,
          cache: reviews,
          chats: engine.answerReview ? reviewChats() : undefined,
          model,
          length: validateReviewLength(
            "length" in input ? input.length : undefined,
          ),
          execution: {
            activity,
            concurrency:
              "concurrency" in input && input.concurrency !== undefined
                ? validatedConcurrency(input.concurrency)
                : undefined,
            slots,
            prepared,
            fresh: "fresh" in input && input.fresh === true,
            overviewOnly,
            resumeDescription,
            snapshot:
              "snapshot" in input && typeof input.snapshot === "string"
                ? input.snapshot
                : undefined,
            progress:
              "stream" in input && input.stream === true
                ? (progress) => {
                    if (!signal.aborted) sendProgress(id, progress);
                  }
                : undefined,
          },
        });
        signal.throwIfAborted();
        return report;
      } finally {
        requests.activeReviews.delete(id);
      }
    },
  );
}
