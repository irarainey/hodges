import type { CacheScope } from "../../cache/sqlite-store";
import type { Credentials } from "../../contracts/account";
import { reviewPatchChars, seedGithubPreviews } from "../../diff/preview";
import { recordReviewMetric } from "../../observability/review-metrics";
import {
  creditPreparedSnapshot,
  type SourceReadObserver,
  type SourceReadTotals,
} from "../../observability/source-read-metrics";
import type { RepositoryGrant } from "../../repository/address";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { changedFiles } from "../changed-files";
import { commitTime } from "../commit-time";
import {
  type CommitSummary,
  type DetailList,
  isRecord,
  list,
  object,
  type PullContext,
  type PullDescription,
  type PullDetails,
  pullContext,
  text,
} from "../context";
import { withFileCommits } from "../file-commits";
import { githubEvidencePage } from "../github-files";
import { queueStamp } from "../list/item";
import { collect, pages } from "../pagination";
import { fileSource, sourceStamp, verifySource } from "../revision";
import { comparisonEvidence } from "./comparison-evidence";
import {
  displayListing,
  needsListingRetry,
  sameFileListing,
} from "./display-listing";
import {
  deferredEntryReader,
  type ProviderFile,
  type retainPatches,
} from "./patches";

export type PreparedSnapshot = SourceReadTotals & {
  details: PullDetails;
  entries: ProviderFile[];
  deferred: ReturnType<typeof retainPatches>;
  root: string;
};

export const maxSnapshotChars = 2_000_000;

export function metadataChars(details: PullDetails) {
  return details.files.items.reduce(
    (sum, f) =>
      sum + f.path.length + f.status.length + (f.previousPath?.length ?? 0),
    details.description.length +
      details.title.length +
      details.commits.items.reduce(
        (sum, c) =>
          sum + c.message.length + c.id.length + (c.soleParent?.length ?? 0),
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
    parents: unknown,
  ) {
    const parent =
      Array.isArray(parents) && parents.length === 1 ? parents[0] : undefined;
    const sha = isRecord(parent) ? parent.sha : parent;
    return {
      id: text(id, "commit.id"),
      message: text(message, "commit.message"),
      time: commitTime(commit),
      soleParent: isGitObjectId(sha) ? sha : undefined,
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
          return summary(row.sha, commit.message, commit, row.parents);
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
              ...summary(row.id, row.message, row, row.parent_ids),
              time: Number.isFinite(time) ? time : undefined,
            };
          },
          match,
          ctx.immutable && {
            cache: {
              scope: ctx.immutable.scope,
              repository: ctx.immutable.repository,
              kind: "mr-commit-page",
              key: String(ctx.pr.iid),
            },
            endpoint: new URL(`${ctx.root.href}/${ctx.pr.iid}/commits`),
            signal: ctx.immutable.signal,
          },
        )
      : await collect(async (cursor) => {
          const { data, headers } = await ctx.read("/commits", {
            $top: "100",
            ...(cursor && { continuationToken: cursor }),
          });
          const items = list(object(data, "commits").value, "commits").map(
            (value) => {
              const row = object(value, "commits");
              return summary(row.commitId, row.comment, row, row.parents);
            },
          );
          return { items, next: headers.get("x-ms-continuationtoken") || null };
        }, match);
  // GitHub lists PR commits oldest first. Break ties (including missing
  // dates) in newest-first provider order, after collecting every page.
  if (ctx.github) items.reverse();
  items.sort((a, b) =>
    a.time === b.time ? 0 : (b.time ?? -Infinity) - (a.time ?? -Infinity),
  );
  return {
    items: items.map(({ id, message, time, soleParent }) => ({
      id,
      message,
      ...(soleParent && { soleParent }),
      ...(Number.isFinite(time) && { committedAt: time }),
    })),
    truncated,
  };
}

export type SnapshotPreview = (
  wording: PullDescription,
  ctx: PullContext,
  signal: AbortSignal,
  source: Promise<{
    source: Awaited<ReturnType<typeof fileSource>>;
    listing: ReturnType<typeof displayListing>;
  }>,
) => void | Promise<void>;

export async function loadSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  onRead?: SourceReadObserver,
  cache?: CacheScope,
  onPreview?: SnapshotPreview,
  objectCache = cache,
) {
  const stopReads = new AbortController();
  const readSignal = lifetime
    ? AbortSignal.any([lifetime, stopReads.signal])
    : stopReads.signal;
  const ctx = await pullContext(
    grant,
    credentials,
    number,
    readSignal,
    onRead,
    objectCache,
  );
  const { pr } = ctx;
  const body = ctx.github ? pr.body : pr.description;
  const description = body == null ? "" : text(body, "pull.description");
  const title = text(pr.title, "pull.title");
  const wording = { title, description };
  try {
    const source = fileSource(ctx).then((source) => ({
      source,
      listing: displayListing(ctx, source, objectCache, grant.url, number),
    }));
    if (onPreview) await onPreview(wording, ctx, readSignal, source);
    readSignal.throwIfAborted();
    return await collectSnapshot(
      ctx,
      source,
      wording,
      readSignal,
      grant.url,
      number,
      patchChars,
      prepared,
      cache,
    );
  } catch (error) {
    stopReads.abort();
    throw error;
  }
}

async function collectSnapshot(
  ctx: PullContext,
  sourceRead: Parameters<SnapshotPreview>[3],
  { title, description }: PullDescription,
  readSignal: AbortSignal,
  repository: string,
  number: number,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  cache?: CacheScope,
) {
  const { github, pr } = ctx;
  const { source, listing } = await sourceRead;
  const stamp = queueStamp(pr, github, source.revision);
  readSignal.throwIfAborted();
  const evidence = comparisonEvidence(ctx, source, number);
  if (
    !ctx.gitlab &&
    prepared &&
    !needsListingRetry(ctx, prepared.details) &&
    (!listing?.details ||
      sameFileListing(prepared.details.files, listing.details.files)) &&
    stamp &&
    prepared.root === ctx.root.href &&
    prepared.details.queueStamp === stamp &&
    description === prepared.details.description &&
    prepared.details.revision === source.revision
  ) {
    recordReviewMetric("snapshotHits");
    creditPreparedSnapshot(prepared);
    return {
      ctx,
      details: prepared.details,
      entries: prepared.entries,
      resolveEntry: deferredEntryReader(
        prepared.deferred,
        async (page) => (await githubEvidencePage(ctx, page)).entries,
        evidence?.one,
      ),
    };
  }
  if (listing?.details && cache)
    return {
      details: { ...listing.details, title, description, queueStamp: stamp },
      ctx,
      entries: [],
      displayOnly: true,
    };
  if (
    listing?.details &&
    patchChars === reviewPatchChars &&
    !listing.details.files.truncated
  ) {
    const entries = await evidence?.restore(
      listing.details.files.items,
      (page) => githubEvidencePage(ctx, page),
      () => verifySource(ctx, listing.binding, readSignal),
    );
    if (entries)
      return {
        ctx,
        details: { ...listing.details, title, description, queueStamp: stamp },
        entries,
      };
  }
  const [commits, entries] = await Promise.all([
    listing?.details?.commits ?? pullCommits(ctx),
    changedFiles(
      ctx,
      undefined,
      ctx.gitlab && cache ? undefined : patchChars,
      source,
    ),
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
  // Mutable PR pages can also seed commit paths and review tickets. Their
  // revision check must not depend on whether the listing fits in SQLite.
  const witness =
    listing?.binding ?? ((github || ctx.gitlab) && sourceStamp(ctx, source));
  if (witness) await verifySource(ctx, witness, readSignal);
  readSignal.throwIfAborted();
  if (
    ctx.immutable &&
    listing &&
    metadataChars(details) <= maxSnapshotChars &&
    Buffer.byteLength(JSON.stringify(details)) <= maxSnapshotChars
  ) {
    const scope = ctx.immutable.scope;
    scope.transaction(() => {
      listing.save(details);
      if (patchChars === reviewPatchChars && !files.truncated)
        evidence?.save(entries.items);
      if (github && patchChars === reviewPatchChars)
        seedGithubPreviews(
          scope,
          repository,
          number,
          listing.binding,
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
  onRead?: SourceReadObserver,
  objectCache?: CacheScope,
) {
  const result = await loadSnapshot(
    grant,
    credentials,
    number,
    lifetime,
    patchChars,
    prepared,
    onRead,
    undefined,
    undefined,
    objectCache,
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
  const signal = lifetime ?? new AbortController().signal;
  const { ctx, details } = await readPullSnapshot(
    grant,
    credentials,
    number,
    signal,
  );
  return withFileCommits(ctx, details, grant.url, number, signal);
}
