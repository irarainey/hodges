import type { activityLog } from "@workspace/core/activity-log";
import type { AnalysisEngine, ReviewLength } from "@workspace/core/contracts";
import { readFileChange } from "@workspace/core/file-change";
import { readOpenPull } from "@workspace/core/pull-details";
import { readPullPage } from "@workspace/core/pull-queue";
import {
  modelListRequestTimeoutMs,
  modelRequestDeadline,
  RepositoryError,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import {
  hostModelSlots,
  validatedConcurrency,
} from "@workspace/core/review-scheduler";
import { openReviewedPull } from "@workspace/core/review-selection";
import type { CacheScope } from "@workspace/core/sqlite-store";
import { channels } from "../ipc/channels";
import {
  type DesktopRequests,
  isRequestId,
  type RegisterRepositoryHandler,
  withDisplayRead,
} from "../ipc/requests";
import { type ReviewEngine, registerReviewHandlers } from "../review/handlers";
import { registerBranchHandlers } from "./branches";
import { registerDisplayReads } from "./display-reads";
import { createRepositorySession, type RepositoryVault } from "./session";

export function registerRepositoryHandlers(
  handleRepository: RegisterRepositoryHandler,
  vault: RepositoryVault,
  engine: ReviewEngine & Pick<AnalysisEngine, "listReviewModels">,
  requests: DesktopRequests,
  store?: CacheScope,
  preferenceScope?: CacheScope,
  activity?: ReturnType<typeof activityLog>,
  document?: AbortSignal,
) {
  const session = createRepositorySession(
    vault,
    store,
    preferenceScope,
    document,
  );
  const {
    slots,
    savedRepository,
    preferences,
    prepared,
    reviews,
    reviewChats,
    reviewGuidance,
  } = session;
  let listingModels = false;
  function listRating(
    url: string,
    model: string | undefined,
    length: ReviewLength,
  ) {
    const guidance = reviewGuidance(url);
    return (number: number, stamp?: string) =>
      reviews.displayRating(url, number, stamp, model, length, guidance);
  }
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
        const signal = modelRequestDeadline(modelListRequestTimeoutMs).signal(
          session.signal,
        );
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
    session.connect,
  );
  handleRepository(
    channels.removeRepository,
    "Unable to remove saved repository access",
    session.remove,
  );
  handleRepository(
    channels.clearReviewData,
    "Could not clear local review data.",
    async (input) => {
      if (input !== undefined)
        throw new RepositoryError("Invalid clear review data request.");
      session.clearReviewData();
    },
  );
  handleRepository(
    channels.listPullRequests,
    "Unable to load pull requests",
    async (input, send) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("page" in input) ||
        !("id" in input) ||
        !isRequestId(input.id) ||
        !("stream" in input) ||
        typeof input.stream !== "boolean"
      )
        throw new RepositoryError("Invalid repository request.");
      const { id, stream } = input;
      const page = validatePage(input.page);
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const model = validateReviewModelProfile(
        "model" in input ? input.model : undefined,
      );
      return withDisplayRead(requests, id, async (cancel) => {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const signal = AbortSignal.any([lifetime, cancel]);
        const result = await readPullPage(grant, credentials, page, {
          signal,
          cache: store,
          rating: listRating(grant.url, model, length),
          onPreview: stream ? (preview) => send(id, preview) : undefined,
        });
        signal.throwIfAborted();
        return result;
      });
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
      const result = await readOpenPull(
        grant,
        credentials,
        number,
        signal,
        listRating(grant.url, model, length),
        store,
      );
      signal.throwIfAborted();
      return result;
    },
  );
  handleRepository(
    channels.getPullDetails,
    "Unable to load pull request details",
    async (input, sendProgress) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("number" in input) ||
        !("id" in input) ||
        !isRequestId(input.id)
      )
        throw new RepositoryError("Invalid pull request details request.");
      const id = input.id;
      const number = validatePullNumber(input.number);
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const model = validateReviewModelProfile(
        "model" in input ? input.model : undefined,
      );
      return withDisplayRead(requests, id, async (display) => {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const signal = AbortSignal.any([lifetime, display]);
        const result = await openReviewedPull(
          prepared,
          reviews,
          {
            guidance: reviewGuidance(grant.url),
            grant,
            credentials,
            number,
            signal,
            model,
            length,
            chats: engine.answerReview ? reviewChats() : undefined,
          },
          "stream" in input && input.stream === true
            ? (value) => {
                if (!signal.aborted) sendProgress(id, value);
              }
            : undefined,
        );
        signal.throwIfAborted();
        return result;
      });
    },
  );
  registerDisplayReads(handleRepository, session, requests, store);
  registerBranchHandlers(handleRepository, session, engine, requests, activity);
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
        !isRequestId(input.id)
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
          prepared.azurePreviews,
        );
        signal.throwIfAborted();
        return result;
      } finally {
        if (requests.preview?.controller === controller)
          requests.preview = undefined;
      }
    },
  );
  registerReviewHandlers(handleRepository, session, engine, requests, activity);
  return session.reset;
}
