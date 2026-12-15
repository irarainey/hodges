import { RepositoryError } from "./errors";

// Validate a replacement before disturbing the current grant. A newer
// connection attempt or removal must win even if validation finishes late.
export class PendingRepositoryConnections {
  private readonly attempts = new Map<string, AbortController>();

  constructor(private readonly sources: RepositoryLifetimes) {}

  cancel(url: string) {
    this.attempts.get(url)?.abort();
  }

  async connect<T>(
    { url, tokenFrom }: { url: string; tokenFrom?: string },
    lifetime: AbortSignal,
    validate: (signal: AbortSignal) => Promise<T>,
    save: (validated: T) => void | Promise<void>,
  ) {
    this.cancel(url);
    const attempt = new AbortController();
    this.attempts.set(url, attempt);
    const access = tokenFrom
      ? this.sources.signal(tokenFrom, attempt.signal)
      : attempt.signal;
    const signal = AbortSignal.any([lifetime, access]);
    try {
      const validated = await validate(signal);
      signal.throwIfAborted();
      await save(validated);
      signal.throwIfAborted();
    } catch (error) {
      if (access.aborted)
        throw new RepositoryError(
          "This repository connection has changed. Reconnect it in Setup.",
        );
      throw error;
    } finally {
      if (this.attempts.get(url) === attempt) this.attempts.delete(url);
    }
  }
}

// Grant replacement must also cancel readers that have not reached the cache yet.
export class RepositoryLifetimes {
  private grants = new Map<string, AbortController>();
  signal(url: string, lifetime: AbortSignal) {
    let grant = this.grants.get(url);
    if (!grant) {
      grant = new AbortController();
      this.grants.set(url, grant);
    }
    return AbortSignal.any([lifetime, grant.signal]);
  }
  revoke(url: string) {
    this.grants.get(url)?.abort();
    this.grants.delete(url);
  }
  clear() {
    for (const grant of this.grants.values()) grant.abort();
    this.grants.clear();
  }
}
