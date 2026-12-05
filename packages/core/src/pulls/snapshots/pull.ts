import type { CacheScope } from "../../cache/sqlite-store";
import type { Credentials } from "../../contracts/account";
import { reviewPatchChars, seedGithubPreviews } from "../../diff/preview";
import { recordReviewMetric } from "../../observability/review-metrics";
import type { RepositoryGrant } from "../../repository/address";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { changedFiles, githubFile } from "../changed-files";
import { commitTime } from "../commit-time";
import {
  type CommitSummary,
  type DetailList,
  list,
  object,
  type PullContext,
  type PullDescription,
  type PullDetails,
  pullContext,
  text,
} from "../context";
import { gitlabFiles } from "../gitlab-diffs";
import { queueStamp } from "../list/item";
import { collect, pages } from "../pagination";
import {
  fileSource,
  listingStamp,
  sourceStamp,
  verifySource,
} from "../revision";
import {
  deferredEntryReader,
  type ProviderFile,
  type retainPatches,
} from "./patches";

export type PreparedSnapshot = {
  details: PullDetails;
  entries: ProviderFile[];
  deferred: ReturnType<typeof retainPatches>;
  root: string;
  reads: number;
};

export const maxSnapshotChars = 2_000_000;

export function metadataChars(details: PullDetails) {
  return details.files.items.reduce(
    (sum, f) =>
      sum + f.path.length + f.status.length + (f.previousPath?.length ?? 0),
    details.description.length +
      details.title.length +
      details.commits.items.reduce(
        (sum, c) => sum + c.message.length + c.id.length,
        0,
      ),
  );
}

export async function pullCommits(
  ctx: PullContext,
  findId?: string,
): Promise<DetailList<CommitSummary>> {
  function summary(
    id: unknown,
    message: unknown,
    commit: Record<string, unknown>,
  ) {
    return {
      id: text(id, "commit.id"),
      message: text(message, "commit.message"),
      time: commitTime(commit) ?? -Infinity,
    };
  }
  const match = findId
    ? (commit: ReturnType<typeof summary>) => commit.id === findId
    : undefined;
  const { items, truncated } = ctx.github
    ? await pages(
        ctx,
        "/commits",
        (row) => {
          const commit = object(row.commit, "commits");
          return summary(row.sha, commit.message, commit);
        },
        match,
      )
    : ctx.gitlab
      ? await pages(
          ctx,
          "/commits",
          (row) => {
            const time =
              typeof row.committed_date === "string"
                ? Date.parse(row.committed_date)
                : NaN;
            return {
              id: text(row.id, "commit.id"),
              message: text(row.message, "commit.message"),
              time: Number.isFinite(time) ? time : -Infinity,
            };
          },
          match,
        )
      : await collect(async (cursor) => {
          const { data, headers } = await ctx.read("/commits", {
            $top: "100",
            ...(cursor && { continuationToken: cursor }),
          });
          const items = list(object(data, "commits").value, "commits").map(
            (value) => {
              const row = object(value, "commits");
              return summary(row.commitId, row.comment, row);
            },
          );
          return { items, next: headers.get("x-ms-continuationtoken") || null };
        }, match);
  // GitHub lists PR commits oldest first. Break ties (including missing
  // dates) in newest-first provider order, after collecting every page.
  if (ctx.github) items.reverse();
  items.sort((a, b) => (a.time === b.time ? 0 : b.time - a.time));
  return {
    items: items.map(({ id, message, time }) => ({
      id,
      message,
      ...(Number.isFinite(time) && { committedAt: time }),
    })),
    truncated,
  };
}

export type SnapshotPreview = (
  wording: PullDescription,
  ctx: PullContext,
  signal: AbortSignal,
) => void | Promise<void>;

export async function loadSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  onRead?: () => void,
  cache?: CacheScope,
  onPreview?: SnapshotPreview,
) {
  const stopReads = new AbortController();
  const readSignal = lifetime
    ? AbortSignal.any([lifetime, stopReads.signal])
    : stopReads.signal;
  const ctx = await pullContext(grant, credentials, number, readSignal, onRead);
  const { pr } = ctx;
  const body = ctx.github ? pr.body : pr.description;
  const description = body == null ? "" : text(body, "pull.description");
  const title = text(pr.title, "pull.title");
  const wording = { title, description };
  try {
    const [, result] = await Promise.all([
      onPreview?.(wording, ctx, readSignal),
      collectSnapshot(
        ctx,
        wording,
        readSignal,
        grant.url,
        number,
        patchChars,
        prepared,
        cache,
      ),
    ]);
    return result;
  } catch (error) {
    stopReads.abort();
    throw error;
  }
}

async function collectSnapshot(
  ctx: PullContext,
  { title, description }: PullDescription,
  readSignal: AbortSignal,
  repository: string,
  number: number,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  cache?: CacheScope,
) {
  const { github, pr, read } = ctx;
  const stamp = queueStamp(pr, github);
  const source = await fileSource(ctx);
  readSignal.throwIfAborted();
  if (
    !ctx.gitlab &&
    prepared &&
    stamp &&
    prepared.root === ctx.root.href &&
    prepared.details.queueStamp === stamp &&
    description === prepared.details.description &&
    prepared.details.revision === source.revision
  ) {
    recordReviewMetric("snapshotHits");
    recordReviewMetric("sourceReads", prepared.reads);
    return {
      ctx,
      details: prepared.details,
      entries: prepared.entries,
      resolveEntry: deferredEntryReader(prepared.deferred, async (page) => {
        const { data } = await read("/files", {
          per_page: "100",
          page: String(page),
        });
        return list(data).map((row) =>
          githubFile(object(row), page, reviewPatchChars),
        );
      }),
    };
  }
  // Legacy Azure PRs expose last-merge tips but no independent iteration
  // witness for their mutable PR commits endpoint.
  const binding =
    cache && (github || source.iteration) && sourceStamp(ctx, source);
  const cacheKind = "pr-details-v4";
  const key = String(number);
  const listing = binding ? listingStamp(ctx, source) : undefined;
  if (binding) {
    const hit = cache?.get<{
      binding: string;
      listing?: string;
      details: PullDetails;
    }>(repository, cacheKind, key);
    if (
      hit &&
      (hit.binding === binding ||
        (hit.listing === listing &&
          !hit.details.files.truncated &&
          !hit.details.commits.truncated))
    )
      return {
        details: { ...hit.details, title, description, queueStamp: stamp },
        ctx,
        entries: [],
        displayOnly: true,
      };
  }
  const [commits, entries] = await Promise.all([
    pullCommits(ctx),
    ctx.gitlab && cache
      ? gitlabFiles(ctx, source.before, source.after, {
          display: { scope: cache, repository, signal: readSignal },
        }).then((files) => ({ ...files, revision: source.revision }))
      : changedFiles(ctx, undefined, patchChars, source),
  ]);
  const files = {
    items: entries.items.map(({ file }) => file),
    truncated: entries.truncated,
  };
  if (github) {
    if (typeof pr.commits === "number" && pr.commits > commits.items.length)
      commits.truncated = true;
    if (
      typeof pr.changed_files === "number" &&
      pr.changed_files > files.items.length
    )
      files.truncated = true;
  }
  const details: PullDetails = {
    ...(isGitObjectId(source.after) && { headCommit: source.after }),
    title,
    description,
    commits,
    files,
    revision: entries.revision,
    queueStamp: stamp,
  };
  if (ctx.gitlab) {
    // Both paginated listings are mutable MR views. Verify the pair even
    // when no cache is configured, before exposing a revision-labelled list.
    const witness = sourceStamp(ctx, source);
    if (witness) await verifySource(ctx, witness, readSignal);
  }
  if (
    binding &&
    metadataChars(details) <= maxSnapshotChars &&
    Buffer.byteLength(JSON.stringify(details)) <= maxSnapshotChars
  ) {
    // GitHub's paginated files/commits endpoints are mutable PR views. Never
    // label their output with a tip that moved while pages were in flight.
    await verifySource(ctx, binding, readSignal);
    readSignal.throwIfAborted();
    cache?.transaction(() => {
      cache.set(repository, cacheKind, key, { binding, listing, details });
      if (github && patchChars === reviewPatchChars)
        seedGithubPreviews(
          cache,
          repository,
          number,
          binding,
          details.revision,
          entries.items,
        );
    });
  }
  return { details, ctx, entries: entries.items };
}

// Review callers may use a verified in-memory handoff, never a display-only
// cache entry with no patch evidence.
export async function readPullSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  onRead?: () => void,
) {
  const result = await loadSnapshot(
    grant,
    credentials,
    number,
    lifetime,
    patchChars,
    prepared,
    onRead,
  );
  if (
    result.ctx.gitlab &&
    patchChars !== undefined &&
    (result.details.files.truncated || result.details.commits.truncated)
  )
    throw new RepositoryError(
      "GitLab did not return the complete merge request listing. No whole-MR rating was assigned.",
    );
  return result;
}

export async function readPullDetails(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
): Promise<PullDetails> {
  return (await readPullSnapshot(grant, credentials, number, lifetime)).details;
}
