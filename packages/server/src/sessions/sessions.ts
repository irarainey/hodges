import { createHash, randomUUID } from "node:crypto";
import type { AuthProvider, Credentials } from "@workspace/core/contracts";
import { DescriptionImageCache } from "@workspace/core/description-image";
import {
  GitHubConnection,
  type GitHubLogin,
} from "@workspace/core/github-login";
import {
  PendingRepositoryConnections,
  PreparedPulls,
  RepositoryLifetimes,
} from "@workspace/core/pull-details";
import type {
  RepositoryGrant,
  repositoryConnection,
} from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import { ReviewChats } from "@workspace/core/review-chat";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";
import { type CacheScope, SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import {
  type SavedCredentials,
  type SavedSession,
  SessionStorage,
} from "./storage";

export const sessionSeconds = 3600;
export const preferenceSeconds = 365 * 24 * 3600;

class Session implements AuthProvider {
  readonly lifetime = new AbortController();
  testingConnection = false;
  activeReviews = 0;
  listingModels = false;
  githubLogin?: Promise<GitHubLogin>;
  readonly reviews: ReviewCache;
  readonly prepared: PreparedPulls;
  readonly descriptionImages = new DescriptionImageCache();
  readonly sources = new RepositoryLifetimes();
  readonly slots = new SessionReviewSlots();
  readonly scope?: CacheScope;
  private chat?: ReviewChats;
  private transientChats?: SqliteStore;
  readonly expires: number;
  private credentials: Credentials | null;
  private timer: ReturnType<typeof setTimeout>;
  private readonly connecting = new PendingRepositoryConnections(this.sources);

  constructor(
    private state: SavedSession,
    private readonly id: string,
    private readonly storage: SessionStorage | undefined,
    onExpire: () => void,
  ) {
    this.expires = state.expires;
    this.scope = storage?.cache(id, state.expires);
    this.reviews = new ReviewCache(this.scope);
    this.prepared = new PreparedPulls(this.scope);
    this.credentials = this.connection(state.credentials);
    this.timer = setTimeout(onExpire, this.expires - Date.now());
    this.timer.unref();
  }

  private save(next: SavedSession) {
    this.lifetime.signal.throwIfAborted();
    if (this.expires <= Date.now()) throw new Error("Session expired.");
    this.storage?.save(this.id, next);
    this.state = next;
  }
  private connection(saved: SavedCredentials | null) {
    if (saved?.mode !== "github" || !saved.refresh) return saved;
    return new GitHubConnection(saved, async (previous, next) => {
      if (this.state.credentials !== previous)
        throw new Error("This connection was replaced.");
      this.save({ ...this.state, credentials: next });
    });
  }
  async read() {
    return this.credentials;
  }
  async write(credentials: SavedCredentials | null) {
    this.save({ ...this.state, credentials });
    this.credentials = this.connection(credentials);
  }
  get byokUrl() {
    return this.credentials?.mode === "byok"
      ? this.credentials.baseUrl
      : undefined;
  }
  get repositories(): readonly RepositoryGrant[] {
    return this.state.repositories;
  }
  grant(url: string) {
    return this.repositories.find((grant) => grant.url === url);
  }
  get chats() {
    this.lifetime.signal.throwIfAborted();
    if (!this.chat) {
      let scope = this.scope;
      if (!scope) {
        this.transientChats = new SqliteStore(":memory:");
        scope = this.transientChats.scope(this.id, this.expires);
      }
      this.chat = new ReviewChats(scope);
    }
    return this.chat;
  }
  private clearRepository(url: string) {
    this.sources.revoke(url);
    this.descriptionImages.clear(url);
    this.reviews.forget(url);
    this.transientChats?.scope(this.id).forget(url);
    this.prepared.clear();
  }
  connect(
    request: ReturnType<typeof repositoryConnection>,
    validate: (
      grant: RepositoryGrant,
      signal: AbortSignal,
    ) => Promise<(() => void) | undefined>,
  ) {
    const grant = request.resolve(this.repositories);
    return this.connecting.connect(
      request,
      this.lifetime.signal,
      (signal) => validate(grant, signal),
      (seedTarget) => {
        this.setGrant(grant);
        seedTarget?.();
      },
    );
  }
  setGrant(grant: RepositoryGrant) {
    if (this.grant(grant.url)) this.clearRepository(grant.url);
    this.save({
      ...this.state,
      repositories: [
        ...this.repositories.filter(({ url }) => url !== grant.url),
        grant,
      ],
    });
  }
  forget(url: string) {
    this.connecting.cancel(url);
    this.clearRepository(url);
    if (this.grant(url))
      this.save({
        ...this.state,
        repositories: this.repositories.filter((grant) => grant.url !== url),
      });
  }
  private stopRepositoryWork() {
    this.descriptionImages.clear();
    this.sources.clear();
    this.prepared.clear();
    this.transientChats?.close();
    this.transientChats = undefined;
    this.chat = undefined;
  }
  clearReviewData() {
    this.stopRepositoryWork();
    this.reviews.clear();
  }
  stop() {
    clearTimeout(this.timer);
    this.lifetime.abort();
    this.stopRepositoryWork();
    this.githubLogin = undefined;
    this.credentials = null;
    this.state = { expires: this.expires, credentials: null, repositories: [] };
  }
}

function sessionId(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

export class Sessions {
  private entries = new Map<string, Session>();
  private transientPreferences?: SqliteStore;
  readonly preferenceSigningKey: string;
  constructor(private readonly storage?: SessionStorage) {
    this.preferenceSigningKey = storage?.preferenceSigningKey() ?? randomUUID();
  }

  static open(directory: string) {
    return new Sessions(new SessionStorage(directory));
  }
  preferences(key: string) {
    const id = sessionId(key);
    let scope = this.storage?.preferenceScope(id);
    if (!scope) {
      this.transientPreferences ??= new SqliteStore(":memory:");
      scope = this.transientPreferences.scope(`workspace:${id}`);
    }
    return workspacePreferences(scope, Date.now() + preferenceSeconds * 1000);
  }
  private attach(id: string, state: SavedSession) {
    const session = new Session(state, id, this.storage, () =>
      this.removeId(id),
    );
    this.entries.set(id, session);
    return session;
  }
  get(key: string | undefined) {
    if (!key) return;
    const id = sessionId(key);
    const entry = this.entries.get(id);
    if (entry && entry.expires > Date.now()) return entry;
    const state = !entry && this.storage?.load(id);
    if (state && state.expires > Date.now()) return this.attach(id, state);
    if (entry || state) this.removeId(id);
  }
  prune() {
    for (const [id, session] of this.entries)
      if (session.expires <= Date.now()) this.removeId(id);
    this.storage?.prune();
  }
  create(
    credentials: SavedCredentials | null,
    githubLogin?: Promise<GitHubLogin>,
    repositories?: Iterable<RepositoryGrant>,
  ) {
    const key = randomUUID();
    const id = sessionId(key);
    const state = {
      credentials,
      repositories: Array.from(repositories ?? []),
      expires: Date.now() + sessionSeconds * 1000,
    };
    // Device challenges are process-local. Persist only after approval.
    if (credentials) this.storage?.save(id, state);
    this.attach(id, state).githubLogin = githubLogin;
    return key;
  }
  private removeId(id: string) {
    const session = this.entries.get(id);
    session?.stop();
    this.entries.delete(id);
    this.storage?.remove(id);
    session?.reviews.clear();
  }
  remove(key: string | undefined) {
    if (key) this.removeId(sessionId(key));
  }
  close() {
    // Stop work, but leave valid sessions and completed results for the next process.
    for (const session of this.entries.values()) session.stop();
    this.entries.clear();
    this.storage?.close();
    this.transientPreferences?.close();
  }
}
