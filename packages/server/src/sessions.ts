import type { AuthProvider, Credentials } from "@workspace/core/contracts";
import type { GitHubLogin } from "@workspace/core/github-login";
import type { RepositoryGrant } from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";

// TODO: replace session memory with encrypted, expiring server-side storage.
class Session implements AuthProvider {
  readonly expires = Date.now() + 60 * 60 * 1000;
  readonly lifetime = new AbortController();
  testingConnection = false;
  activeReviews = 0;
  listingModels = false;
  githubLogin?: GitHubLogin;
  readonly repositories = new Map<string, RepositoryGrant>();
  readonly reviews = new ReviewCache();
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
  create(credentials: Credentials | null, githubLogin?: GitHubLogin) {
    const key = crypto.randomUUID();
    const session = new Session(credentials);
    session.githubLogin = githubLogin;
    this.entries.set(key, session);
    return key;
  }
  remove(key: string | undefined) {
    if (!key) return;
    const session = this.entries.get(key);
    session?.lifetime.abort();
    session?.repositories.clear();
    session?.reviews.clear();
    void session?.write(null);
    this.entries.delete(key);
  }
}
