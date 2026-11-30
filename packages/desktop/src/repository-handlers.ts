import { randomUUID } from "node:crypto";
import {
  type AnalysisEngine,
  type ChatDelta,
  type ReviewProgress,
  reviewConcurrency,
} from "@workspace/core/contracts";
import { readFileChange } from "@workspace/core/file-change";
import {
  PendingRepositoryConnections,
  PreparedPulls,
  RepositoryLifetimes,
  readOpenPull,
} from "@workspace/core/pull-details";
import { readPullPage } from "@workspace/core/pull-queue";
import {
  chatRequestTimeoutMs,
  parseRepository,
  RepositoryAccessError,
  RepositoryError,
  reviewRequestTimeout,
  validateGrant,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import { ReviewChats } from "@workspace/core/review-chat";
import {
  hostModelSlots,
  SessionReviewSlots,
  validatedConcurrency,
} from "@workspace/core/review-scheduler";
import {
  openReviewedPull,
  summariseSelection,
} from "@workspace/core/review-selection";
import { type CacheScope, SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import type { InvokeChannel } from "./activity";
import { channels } from "./channels";
import type { Vault } from "./vault";

type RequestHandle = { id: string; controller: AbortController };
export interface DesktopRequests {
  connectionTest?: RequestHandle;
  activeReviews: Map<string, AbortController>;
  chatReads?: AbortController;
  preview?: RequestHandle;
}

export type RegisterRepositoryHandler = (
  channel: InvokeChannel,
  errorMessage: string,
  fn: (
    input: unknown,
    sendProgress: (id: string, progress: ReviewProgress | ChatDelta) => void,
  ) => Promise<unknown>,
) => void;

export function registerRepositoryHandlers(
  handleRepository: RegisterRepositoryHandler,
  vault: Pick<
    Vault,
    "read" | "profile" | "saveRepository" | "removeRepository"
  >,
  engine: Pick<
    AnalysisEngine,
    "listReviewModels" | "summariseFile" | "summarisePull"
  > &
    Partial<Pick<AnalysisEngine, "answerReview" | "checkDescription">>,
  requests: DesktopRequests,
  store?: CacheScope,
  preferenceScope?: CacheScope,
) {
  let sourceLifetime = new AbortController();
  let listingModels = false;
  const reviews = new ReviewCache(store);
  const slots = new SessionReviewSlots();
  const prepared = new PreparedPulls(store);
  const sources = new RepositoryLifetimes();
  const connecting = new PendingRepositoryConnections();
  let chats: ReviewChats | undefined;
  let transientChats: SqliteStore | undefined;
  function reviewChats() {
    if (!chats) {
      let scope = store;
      if (!scope) {
        transientChats = new SqliteStore(":memory:");
        scope = transientChats.scope("desktop");
      }
      chats = new ReviewChats(scope);
    }
    return chats;
  }
  function forgetRepository(url: string) {
    sources.revoke(url);
    reviews.forget(url);
    transientChats?.scope("desktop").forget(url);
    prepared.clear();
  }
  const reviewBusy = () =>
    requests.connectionTest || requests.activeReviews.size >= reviewConcurrency;

  const preferences = preferenceScope && workspacePreferences(preferenceScope);
  const reviewGuidance = () => preferences?.read()?.reviewGuidance;
  if (preferences) {
    handleRepository(
      channels.getPreferences,
      "Cannot read workspace preferences.",
      async () => {
        const saved = preferences.read();
        if (saved) slots.setLimit(saved.concurrentReviews);
        return saved;
      },
    );
    handleRepository(
      channels.updatePreferences,
      "Cannot save workspace preferences.",
      async (input) => {
        const saved = preferences.update(input);
        slots.setLimit(saved.concurrentReviews);
        return saved;
      },
    );
  }
  handleRepository(
    channels.reviewConcurrency,
    "Could not update review concurrency.",
    async (value) => slots.setLimit(validatedConcurrency(value)),
  );
  handleRepository(
    channels.listReviewModels,
    "Could not load review models. Check your connection and try again.",
    async () => {
      if (listingModels)
        throw new RepositoryError(
          "Already loading review models. Try again shortly.",
        );
      listingModels = true;
      try {
        const signal = AbortSignal.any([
          sourceLifetime.signal,
          AbortSignal.timeout(30_000),
        ]);
        const credentials = await vault.read();
        if (!credentials)
          throw new RepositoryError("Sign in to list review models.");
        const models = await hostModelSlots.run(signal, () =>
          engine.listReviewModels(credentials, signal),
        );
        signal.throwIfAborted();
        return models;
      } finally {
        listingModels = false;
      }
    },
  );
  handleRepository(
    channels.connectRepository,
    "Unable to save repository access",
    async (input) => {
      const grant = validateGrant(input);
      await connecting.connect(
        grant.url,
        sourceLifetime.signal,
        async (signal) => {
          const credentials = await vault.read();
          if (!credentials) throw new RepositoryError("Sign in first.");
          await readPullPage(grant, credentials, 1, { signal, compare: false });
        },
        async () => {
          await vault.saveRepository(grant);
          forgetRepository(grant.url);
        },
      );
      return grant.url;
    },
  );
  handleRepository(
    channels.removeRepository,
    "Unable to remove saved repository access",
    async (input) => {
      const { url } = parseRepository(input);
      connecting.cancel(url);
      await vault.removeRepository(url);
      forgetRepository(url);
    },
  );
  async function savedRepository(input: unknown) {
    if (!input || typeof input !== "object" || !("url" in input))
      throw new RepositoryError("Invalid repository request.");
    const { url } = parseRepository(input.url);
    const signal = sources.signal(url, sourceLifetime.signal);
    const profile = await vault.profile();
    const grant = profile?.repositories.find((item) => item.url === url);
    signal.throwIfAborted();
    if (!profile || !grant) {
      sources.revoke(url);
      throw new RepositoryAccessError("Reconnect this repository in Setup.");
    }
    return { grant, credentials: profile.credentials, signal };
  }
  handleRepository(
    channels.listPullRequests,
    "Unable to load pull requests",
    async (input) => {
      if (!input || typeof input !== "object" || !("page" in input))
        throw new RepositoryError("Invalid repository request.");
      const page = validatePage(input.page);
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const model = validateReviewModelProfile(
        "model" in input ? input.model : undefined,
      );
      const { grant, credentials, signal } = await savedRepository(input);
      const guidance = reviewGuidance();
      const result = await readPullPage(grant, credentials, page, {
        signal,
        cache: store,
        rating: (number, stamp) =>
          reviews.displayRating(
            grant.url,
            number,
            stamp,
            model,
            length,
            guidance,
          ),
      });
      signal.throwIfAborted();
      return result;
    },
  );
  handleRepository(
    channels.getOpenPull,
    "Unable to refresh pull request",
    async (input) => {
      if (!input || typeof input !== "object" || !("number" in input))
        throw new RepositoryError("Invalid pull request number.");
      const number = validatePullNumber(input.number);
      const model = validateReviewModelProfile(
        "model" in input ? input.model : undefined,
      );
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const { grant, credentials, signal } = await savedRepository(input);
      const guidance = reviewGuidance();
      const result = await readOpenPull(
        grant,
        credentials,
        number,
        signal,
        (number, stamp) =>
          reviews.displayRating(
            grant.url,
            number,
            stamp,
            model,
            length,
            guidance,
          ),
      );
      signal.throwIfAborted();
      return result;
    },
  );
  handleRepository(
    channels.getPullDetails,
    "Unable to load pull request details",
    async (input) => {
      if (!input || typeof input !== "object" || !("number" in input))
        throw new RepositoryError("Invalid pull request number.");
      const number = validatePullNumber(input.number);
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const model = validateReviewModelProfile(
        "model" in input ? input.model : undefined,
      );
      const { grant, credentials, signal } = await savedRepository(input);
      return openReviewedPull(prepared, reviews, {
        guidance: reviewGuidance(),
        grant,
        credentials,
        number,
        signal,
        model,
        length,
        chats: engine.answerReview ? reviewChats() : undefined,
      });
    },
  );
  handleRepository(
    channels.getFileChange,
    "Could not load this file diff.",
    async (input) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("path" in input) ||
        !("number" in input) ||
        !("id" in input) ||
        typeof input.id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(input.id)
      )
        throw new RepositoryError("Invalid file diff request.");
      const number = validatePullNumber(input.number);
      requests.preview?.controller.abort();
      const controller = new AbortController();
      requests.preview = { id: input.id, controller };
      try {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const signal = AbortSignal.any([lifetime, controller.signal]);
        const result = await readFileChange(
          grant,
          credentials,
          number,
          input.path,
          signal,
          store,
        );
        signal.throwIfAborted();
        return result;
      } finally {
        if (requests.preview?.controller === controller)
          requests.preview = undefined;
      }
    },
  );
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
      const ask =
        request &&
        typeof request === "object" &&
        "action" in request &&
        request.action === "ask";
      const streamId = "streamId" in input ? input.streamId : undefined;
      if (
        streamId !== undefined &&
        (!ask ||
          typeof streamId !== "string" ||
          !/^[a-f0-9-]{36}$/.test(streamId))
      )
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
        typeof input.id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(input.id)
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
            concurrency:
              "concurrency" in input && input.concurrency !== undefined
                ? validatedConcurrency(input.concurrency)
                : undefined,
            slots,
            prepared,
            fresh: "fresh" in input && input.fresh === true,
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

  return function resetRepositoryAccess() {
    sourceLifetime.abort();
    sources.clear();
    reviews.clear();
    prepared.clear();
    transientChats?.close();
    transientChats = undefined;
    chats = undefined;
    sourceLifetime = new AbortController();
  };
}
