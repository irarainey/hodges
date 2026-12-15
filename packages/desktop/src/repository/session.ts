import {
  checkRepositoryConnection,
  repositoryBranchTarget,
} from "@workspace/core/branches";
import { DescriptionImageCache } from "@workspace/core/description-image";
import {
  PendingRepositoryConnections,
  PreparedPulls,
  RepositoryLifetimes,
} from "@workspace/core/pull-details";
import {
  parseRepository,
  RepositoryAccessError,
  RepositoryError,
  repositoryConnection,
} from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import { ReviewChats } from "@workspace/core/review-chat";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";
import { type CacheScope, SqliteStore } from "@workspace/core/sqlite-store";
import {
  guidanceForRepository,
  workspacePreferences,
} from "@workspace/core/workspace-preferences";
import type { ProfileVault } from "../account/profile-vault";

export type RepositoryVault = Pick<
  ProfileVault,
  "read" | "profile" | "saveRepository" | "removeRepository"
>;

export function createRepositorySession(
  vault: RepositoryVault,
  store?: CacheScope,
  preferenceScope?: CacheScope,
  document?: AbortSignal,
) {
  let sourceLifetime = new AbortController();
  const lifetime = () =>
    document
      ? AbortSignal.any([document, sourceLifetime.signal])
      : sourceLifetime.signal;

  const reviews = new ReviewCache(store);
  const slots = new SessionReviewSlots();
  const prepared = new PreparedPulls(store);
  const descriptionImages = new DescriptionImageCache();
  const sources = new RepositoryLifetimes();
  const connecting = new PendingRepositoryConnections(sources);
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
    descriptionImages.clear(url);
    reviews.forget(url);
    transientChats?.scope("desktop").forget(url);
    prepared.clear();
  }

  const preferences = preferenceScope && workspacePreferences(preferenceScope);
  const reviewGuidance = (url: string) =>
    guidanceForRepository(preferences?.read(), url);

  async function savedRepository(input: unknown) {
    if (!input || typeof input !== "object" || !("url" in input))
      throw new RepositoryError("Invalid repository request.");
    const { url } = parseRepository(input.url);
    const signal = sources.signal(url, lifetime());
    const profile = await vault.profile();
    const grant = profile?.repositories.find((item) => item.url === url);
    signal.throwIfAborted();
    if (!profile || !grant) {
      sources.revoke(url);
      throw new RepositoryAccessError("Reconnect this repository in Setup.");
    }
    return { grant, credentials: profile.credentials, signal };
  }

  async function connect(input: unknown) {
    const request = repositoryConnection(input);
    await connecting.connect(
      request,
      lifetime(),
      async (signal) => {
        const profile = await vault.profile();
        signal.throwIfAborted();
        if (!profile) throw new RepositoryError("Sign in first.");
        const grant = request.resolve(profile.repositories);
        const seedTarget = await checkRepositoryConnection(
          preferences,
          grant,
          profile.credentials,
          signal,
        );
        return { grant, seedTarget };
      },
      async ({ grant, seedTarget }) => {
        await vault.saveRepository(grant);
        forgetRepository(grant.url);
        seedTarget?.();
      },
    );
    return request.url;
  }

  async function remove(input: unknown) {
    const { url } = parseRepository(input);
    connecting.cancel(url);
    await vault.removeRepository(url);
    forgetRepository(url);
  }

  function clearReviewData() {
    descriptionImages.clear();
    sources.clear();
    reviews.clear();
    prepared.clear();
    transientChats?.close();
    transientChats = undefined;
    chats = undefined;
  }
  function reset() {
    sourceLifetime.abort();
    clearReviewData();
    sourceLifetime = new AbortController();
  }

  return {
    savedRepository,
    connect,
    remove,
    clearReviewData,
    reset,
    get signal() {
      return lifetime();
    },
    slots,
    preferences,
    targetBranch: (url: string) => repositoryBranchTarget(preferences, url),
    reviewGuidance,
    prepared,
    descriptionImages,
    reviews,
    reviewChats,
  };
}

export type RepositorySession = ReturnType<typeof createRepositorySession>;
