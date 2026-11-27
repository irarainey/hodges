import type { AuthProvider, Credentials } from "@workspace/core/contracts";
import type { GitHubLogin } from "@workspace/core/github-login";
import {
  PreparedPulls,
  RepositoryLifetimes,
} from "@workspace/core/pull-details";
import type { RepositoryGrant } from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";

// TODO: replace session memory with encrypted, expiring server-side storage.
class Session implements AuthProvider {
  readonly expires = Date.now() + 60 * 60 * 1000;
  readonly lifetime = new AbortController();
  testingConnection = false;
  activeReviews = 0;
  listingModels = false;
  githubLogin?: Promise<GitHubLogin>;
  readonly repositories = new Map<string, RepositoryGrant>();
  readonly reviews = new ReviewCache();
  readonly prepared = new PreparedPulls();
  readonly sources = new RepositoryLifetimes();
  readonly slots = new SessionReviewSlots();
  constructor(private credentials: Credentials | null) {}
  async read() {
    return this.credentials;
  }
  async write(value: Credentials | null) {
    this.credentials = value;
  }
}

export class Sessions {
  private entries = new Map<string, Session>();

  get(key: string | undefined) {
    if (!key) return;
    const entry = this.entries.get(key);
    if (entry && entry.expires <= Date.now()) {
      this.remove(key);
      return;
    }
    return entry;
  }
  prune() {
    for (const key of this.entries.keys()) this.get(key);
  }
  create(
    credentials: Credentials | null,
    githubLogin?: Promise<GitHubLogin>,
    repositories?: Iterable<RepositoryGrant>,
  ) {
    const key = crypto.randomUUID();
    const session = new Session(credentials);
    session.githubLogin = githubLogin;
    for (const grant of repositories ?? [])
      session.repositories.set(grant.url, grant);
    this.entries.set(key, session);
    return key;
  }
  remove(key: string | undefined) {
    if (!key) return;
    const session = this.entries.get(key);
    session?.lifetime.abort();
    session?.repositories.clear();
    session?.sources.clear();
    session?.reviews.clear();
    session?.prepared.clear();
    void session?.write(null);
    this.entries.delete(key);
  }
}
