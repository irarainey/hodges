import type { Credentials } from "../contracts/account";
import type { RepositoryGrant } from "../repository/address";
import { pullContext } from "./context";
import { descriptionImageSources } from "./description-markdown";

async function load(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
) {
  const { root, pr, github } = await pullContext(
    grant,
    credentials,
    number,
    signal,
  );
  const text = pr[github ? "body" : "description"];
  return {
    root,
    pr,
    sources: descriptionImageSources(typeof text === "string" ? text : ""),
  };
}

// Only simultaneous readers of this host session share the metadata. The
// entry expires on settlement, not after a TTL or after all images download.
export class LiveImageDescriptions {
  private readonly pending = new Map<
    string,
    {
      repository: string;
      controller: AbortController;
      readers: number;
      result: ReturnType<typeof load>;
    }
  >();

  clear(repository?: string) {
    for (const [key, entry] of this.pending) {
      if (repository !== undefined && entry.repository !== repository) continue;
      this.pending.delete(key);
      entry.controller.abort();
    }
  }

  async read(
    grant: RepositoryGrant,
    credentials: Credentials,
    number: number,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const key = JSON.stringify([grant.url, number]);
    let active = this.pending.get(key);
    if (!active) {
      const controller = new AbortController();
      const result = load(
        grant,
        credentials,
        number,
        controller.signal,
      ).finally(() => {
        if (this.pending.get(key)?.controller === controller)
          this.pending.delete(key);
      });
      active = { repository: grant.url, controller, result, readers: 0 };
      this.pending.set(key, active);
    }
    const entry = active;
    entry.readers++;
    let abort!: () => void;
    try {
      return await new Promise<Awaited<ReturnType<typeof load>>>(
        (resolve, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          entry.result.then(resolve, reject);
        },
      );
    } finally {
      signal.removeEventListener("abort", abort);
      if (!--entry.readers && this.pending.get(key) === entry) {
        this.pending.delete(key);
        entry.controller.abort();
      }
    }
  }
}
