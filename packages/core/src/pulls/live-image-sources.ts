import type { Credentials } from "../contracts/account";
import type { RepositoryGrant } from "../repository/address";
import { type PullContext, pullContext } from "./context";
import { descriptionImageSources } from "./description-markdown";
import { pullCommentsInContext } from "./inline-comments/pull-comments";
import { inlineCommentsInContext } from "./inline-comments/read";

type Scope = "description" | "discussion" | "file";
type Membership = Pick<PullContext, "root" | "pr"> & {
  head?: string;
  source(hash: string, commentId?: string): string | undefined;
};

async function load(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  scope: Scope,
): Promise<Membership> {
  const ctx = await pullContext(grant, credentials, number, signal);
  const { root, pr, github } = ctx;
  if (scope === "description") {
    const text = pr[github ? "body" : "description"];
    const sources = descriptionImageSources(
      typeof text === "string" ? text : "",
    );
    return { root, pr, source: (hash: string) => sources.get(hash) };
  }
  const { comments, head } =
    scope === "file"
      ? await inlineCommentsInContext(ctx, number, signal)
      : {
          comments: await pullCommentsInContext(ctx, number, signal),
          head: undefined,
        };
  const parsed = new Map<string, Map<string, string>>();
  return {
    root,
    pr,
    head,
    source(hash, id) {
      if (!id) return;
      let sources = parsed.get(id);
      if (!sources) {
        const comment = comments.find((comment) => comment.id === id);
        if (!comment) return;
        sources = descriptionImageSources(comment.body);
        parsed.set(id, sources);
      }
      return sources.get(hash);
    },
  };
}

// Only simultaneous readers of this host session share the metadata. The
// entry expires on settlement, not after a TTL or after all images download.
export class LiveImageSources {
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
    scope: Scope,
  ) {
    signal.throwIfAborted();
    const key = JSON.stringify([grant.url, number, scope]);
    let active = this.pending.get(key);
    if (!active) {
      const controller = new AbortController();
      const result = load(
        grant,
        credentials,
        number,
        controller.signal,
        scope,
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
