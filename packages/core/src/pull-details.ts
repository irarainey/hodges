import type { Credentials } from "./contracts";
import { githubLastPage, readQueueItem } from "./pull-queue";
import {
  type QueueRating,
  queueStamp,
  RepositoryError,
  type RepositoryGrant,
  repositoryReader,
  validatePullNumber,
} from "./repositories";
import { recordReviewMetric } from "./review-metrics";
import {
  deferredEntryReader,
  type ProviderFile,
  retainPatches,
} from "./snapshot-patches";

interface CommitSummary {
  id: string;
  message: string;
}
export interface FileSummary {
  path: string;
  status: string;
  previousPath?: string;
}
interface DetailList<T> {
  items: T[];
  truncated: boolean;
}
export interface PullDetails {
  queueStamp?: string;
  revision?: string;
  title: string;
  description: string;
  commits: DetailList<CommitSummary>;
  files: DetailList<FileSummary>;
}

function invalid(): never {
  throw new RepositoryError(
    "The provider returned unexpected pull request details.",
  );
}
function object(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : invalid();
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : invalid();
}
function text(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}

// Follow page numbers or opaque cursors, never provider-supplied URLs.
async function collect<T>(
  load: (cursor: string) => Promise<{ items: T[]; next: string | null }>,
  match?: (item: T) => boolean,
): Promise<DetailList<T>> {
  const items: T[] = [];
  const visited = new Set<string>();
  let cursor: string | null = "";
  while (cursor !== null && visited.size < 30) {
    if (visited.has(cursor)) return invalid();
    visited.add(cursor);
    const page = await load(cursor);
    if (match) {
      const found = page.items.find(match);
      if (found) return { items: [found], truncated: false };
    } else items.push(...page.items);
    cursor = page.next;
  }
  return { items, truncated: cursor !== null };
}

async function pullContext(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  onRead = () => recordReviewMetric("sourceReads"),
) {
  validatePullNumber(number);
  const { github, get, request, pullsUrl } = repositoryReader(
    grant,
    credentials,
    lifetime,
    onRead,
  );
  const root = await pullsUrl();
  const base = `${root.href}/${number}`;
  function read(path: string, params: Record<string, string> = {}) {
    const url = new URL(base + path);
    if (!github) url.searchParams.set("api-version", "7.1");
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    return get(url);
  }
  const pr = object((await read("")).data);
  if ((github ? pr.number : pr.pullRequestId) !== number) return invalid();
  if (
    !github &&
    text(object(pr.repository).id).toLowerCase() !==
      root.pathname.split("/").at(-2)?.toLowerCase()
  )
    return invalid();
  return { github, pr, root, read, get, request };
}
type PullContext = Awaited<ReturnType<typeof pullContext>>;

export async function readOpenPull(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  rating: QueueRating,
) {
  const ctx = await pullContext(grant, credentials, number, signal);
  const { pr, github } = ctx;
  signal.throwIfAborted();
  const state = github ? pr.state : pr.status;
  if (
    github ? state === "closed" : state === "completed" || state === "abandoned"
  )
    return null;
  if (state !== (github ? "open" : "active")) return invalid();
  return readQueueItem(pr, ctx.root, ctx, signal, rating);
}

async function pages<T>(
  { read }: PullContext,
  path: string,
  project: (row: Record<string, unknown>, page: number) => T,
  match?: (item: T) => boolean,
) {
  async function load(page: number) {
    const { data, headers } = await read(path, {
      per_page: "100",
      page: String(page),
    });
    return {
      items: list(data).map((row) => project(object(row), page)),
      links: headers.get("link") ?? "",
    };
  }
  const items: T[] = [];
  let batch = [await load(1)];
  let page = 0;
  while (true) {
    for (const result of batch) {
      page++;
      if (match) {
        const found = result.items.find(match);
        if (found !== undefined) return { items: [found], truncated: false };
      } else items.push(...result.items);
      if (!result.links.includes('rel="next"'))
        return { items, truncated: false };
      if (page === 30) return { items, truncated: true };
    }
    // GitHub's last-page hint lets us overlap a small window of reads.
    // Only use the number, never a URL from the header. Keep lookups lazy.
    const last = githubLastPage(batch.at(-1)?.links ?? "");
    const count =
      !match && Number.isSafeInteger(last) && last > page
        ? Math.min(last - page, 30 - page, 3)
        : 1;
    batch = await Promise.all(
      Array.from({ length: count }, (_, i) => load(page + i + 1)),
    );
  }
}
function githubFile(
  row: Record<string, unknown>,
  page: number,
  patchChars?: number,
): ProviderFile {
  return {
    githubPage: page,
    row:
      patchChars === undefined
        ? {}
        : {
            patch:
              typeof row.patch === "string"
                ? row.patch.slice(0, patchChars + 1)
                : undefined,
            additions:
              typeof row.additions === "number" ? row.additions : undefined,
            deletions:
              typeof row.deletions === "number" ? row.deletions : undefined,
          },
    file: {
      path: text(row.filename),
      status: text(row.status),
      previousPath:
        typeof row.previous_filename === "string"
          ? row.previous_filename
          : undefined,
    },
  };
}

// Use the source tip, not a commit message or the last row of a paginated list.
// Include the comparison base so a retargeted PR cannot reuse old file ratings.
function revision(head: unknown, base: unknown) {
  return typeof head === "string" && head
    ? JSON.stringify([head, typeof base === "string" ? base : null])
    : undefined;
}

function azureFileEntries(rows: unknown[], before: unknown, after: unknown) {
  const items: ProviderFile[] = [];
  for (const row of rows) {
    const change = object(row),
      item = object(change.item);
    if (item.isFolder === true || item.gitObjectType === "tree") continue;
    items.push({
      row: {},
      before,
      after,
      file: {
        path: text(item.path),
        status: text(change.changeType),
        previousPath:
          typeof change.originalPath === "string"
            ? change.originalPath
            : undefined,
      },
    });
  }
  return items;
}

function azureComparison(
  { root, get }: PullContext,
  baseVersion: string,
  targetVersion: string,
  commonBase: boolean,
  match?: (entry: ProviderFile) => boolean,
) {
  return collect(async (cursor) => {
    const url = new URL("diffs/commits", root);
    const skip = Number(cursor);
    url.search = new URLSearchParams({
      "api-version": "7.1",
      diffCommonCommit: String(commonBase),
      baseVersionType: "commit",
      targetVersionType: "commit",
      baseVersion,
      targetVersion,
      $skip: String(skip),
      $top: "100",
    }).toString();
    const data = object((await get(url)).data),
      changes = list(data.changes);
    return {
      items: azureFileEntries(
        changes,
        commonBase ? data.commonCommit : baseVersion,
        targetVersion,
      ),
      next:
        data.allChangesIncluded === true ||
        !changes.length ||
        (data.allChangesIncluded !== false && changes.length < 100)
          ? null
          : String(skip + changes.length),
    };
  }, match);
}

async function changedFiles(
  ctx: PullContext,
  selected?: string,
  patchChars?: number,
) {
  const { github, pr, read } = ctx;
  const match =
    selected === undefined
      ? undefined
      : (entry: ProviderFile) => entry.file.path === selected;
  if (github) {
    const files = await pages(
      ctx,
      "/files",
      (row, page) => githubFile(row, page, patchChars),
      match,
    );
    return {
      ...files,
      revision: revision(
        isRecord(pr.head) && pr.head.sha,
        isRecord(pr.base) && pr.base.sha,
      ),
    };
  }
  if (pr.supportsIterations === false) {
    // Older PRs have no iteration history. Compare their source tip to the merge base.
    const baseVersion = text(object(pr.lastMergeTargetCommit).commitId);
    const targetVersion = text(object(pr.lastMergeSourceCommit).commitId);
    const files = await azureComparison(
      ctx,
      baseVersion,
      targetVersion,
      true,
      match,
    );
    return { ...files, revision: revision(targetVersion, baseVersion) };
  }
  const iterations = list(object((await read("/iterations")).data).value);
  let latest = 0;
  let before: unknown, after: unknown;
  for (const row of iterations) {
    const iteration = object(row);
    const id = iteration.id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)
      return invalid();
    if (id > latest) {
      latest = id;
      before = isRecord(iteration.commonRefCommit)
        ? iteration.commonRefCommit.commitId
        : undefined;
      after = isRecord(iteration.sourceRefCommit)
        ? iteration.sourceRefCommit.commitId
        : undefined;
    }
  }
  if (!latest)
    throw new RepositoryError(
      "Azure DevOps did not return an iteration for this pull request.",
    );
  const files = await collect(async (cursor) => {
    const data = object(
      (
        await read(`/iterations/${latest}/changes`, {
          $compareTo: "0",
          $top: "100",
          $skip: cursor || "0",
        })
      ).data,
    );
    const items = azureFileEntries(list(data.changeEntries), before, after);
    const skip = data.nextSkip;
    if (
      skip != null &&
      (typeof skip !== "number" || !Number.isSafeInteger(skip) || skip < 0)
    )
      return invalid();
    return { items, next: skip ? String(skip) : null };
  }, match);
  return {
    ...files,
    revision: revision(after, before) ?? JSON.stringify(["iteration", latest]),
  };
}

export async function selectedFile(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
) {
  if (
    typeof path !== "string" ||
    !path.length ||
    path.length > 4096 ||
    path.includes("\0")
  )
    throw new RepositoryError("Invalid changed file path.");
  const ctx = await pullContext(grant, credentials, number, signal);
  const files = await changedFiles(ctx, path, reviewPatchChars);
  const [entry] = files.items;
  if (!entry)
    throw new RepositoryError(
      "This file is not listed in the selected pull request. Refresh its details.",
    );
  return { ctx, entry, revision: files.revision };
}

export const reviewPatchChars = 24_000;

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
type PreparedSnapshot = {
  details: PullDetails;
  entries: ProviderFile[];
  deferred: ReturnType<typeof retainPatches>;
  root: string;
  reads: number;
};

// A one-use handoff between details and review, never a long-lived diff cache.
export class PreparedPulls {
  private pending?: {
    id: string;
    url: string;
    number: number;
    expires: number;
    data: PreparedSnapshot;
  };
  private expiry?: ReturnType<typeof setTimeout>;
  clear() {
    clearTimeout(this.expiry);
    this.expiry = undefined;
    this.pending = undefined;
  }
  async open(
    grant: RepositoryGrant,
    credentials: Credentials,
    number: number,
    signal: AbortSignal,
  ) {
    let reads = 0;
    const { details, entries, ctx } = await readPullSnapshot(
      grant,
      credentials,
      number,
      signal,
      reviewPatchChars,
      undefined,
      () => {
        reads++;
      },
    );
    signal.throwIfAborted();
    const metadataChars = entries.reduce(
      (sum, { file }) =>
        sum +
        file.path.length +
        file.status.length +
        (file.previousPath?.length ?? 0),
      details.description.length +
        details.title.length +
        details.commits.items.reduce(
          (sum, c) => sum + c.message.length + c.id.length,
          0,
        ),
    );
    const base = ctx.github ? ctx.pr.base : ctx.pr.lastMergeTargetCommit;
    if (
      !details.queueStamp ||
      !isRecord(base) ||
      typeof base[ctx.github ? "sha" : "commitId"] !== "string" ||
      metadataChars > 2_000_000
    )
      return { details };
    const deferred = retainPatches(entries, 2_000_000 - metadataChars);
    this.clear();
    const id = crypto.randomUUID();
    this.pending = {
      id,
      url: grant.url,
      number,
      expires: Date.now() + 30_000,
      data: { details, entries, deferred, root: ctx.root.href, reads },
    };
    this.expiry = setTimeout(() => this.clear(), 30_000);
    this.expiry.unref();
    return { details, snapshot: id };
  }
  take(url: string, number: number, id: unknown) {
    const entry = this.pending;
    if (
      !entry ||
      entry.id !== id ||
      entry.url !== url ||
      entry.number !== number
    )
      return;
    this.clear();
    if (entry.expires > Date.now()) return entry.data;
  }
}

function pullCommits(
  ctx: PullContext,
  match?: (commit: CommitSummary) => boolean,
) {
  if (ctx.github)
    return pages(
      ctx,
      "/commits",
      (row) => ({
        id: text(row.sha),
        message: text(object(row.commit).message),
      }),
      match,
    );
  return collect(async (cursor) => {
    const { data, headers } = await ctx.read("/commits", {
      $top: "100",
      ...(cursor && { continuationToken: cursor }),
    });
    const items = list(object(data).value).map((value) => {
      const row = object(value);
      return { id: text(row.commitId), message: text(row.comment) };
    });
    return { items, next: headers.get("x-ms-continuationtoken") || null };
  }, match);
}

export async function readCommitSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  sha: string,
  signal: AbortSignal,
) {
  const ctx = await pullContext(grant, credentials, number, signal);
  const [commit] = (await pullCommits(ctx, (row) => row.id === sha)).items;
  if (!commit)
    throw new RepositoryError(
      "This commit is not listed in the selected pull request. Refresh its details.",
    );
  const url = new URL(`commits/${sha}`, ctx.root);
  let message = commit.message;
  let entries: DetailList<ProviderFile>;
  if (ctx.github) {
    entries = await collect(async (cursor) => {
      const page = Number(cursor || "1");
      url.search = new URLSearchParams({
        per_page: "100",
        page: String(page),
      }).toString();
      const { data, headers } = await ctx.get(url).catch((error: unknown) => {
        if (
          error instanceof RepositoryError &&
          (error.status === 403 || error.status === 404)
        )
          throw new RepositoryError(
            "GitHub could not read this commit. Check that the repository credential has Contents: Read-only permission.",
          );
        throw error;
      });
      const row = object(data);
      if (row.sha !== sha) return invalid();
      return {
        items: list(row.files).map((file) =>
          githubFile(object(file), page, reviewPatchChars),
        ),
        next: headers.get("link")?.includes('rel="next"')
          ? String(page + 1)
          : null,
      };
    });
    // GitHub stops returning files after 3,000, even without a next-page link.
    if (entries.items.length >= 3000) entries.truncated = true;
  } else {
    url.searchParams.set("api-version", "7.1");
    const row = object((await ctx.get(url)).data);
    if (row.commitId !== sha) return invalid();
    message = text(row.comment);
    const [parent] = list(row.parents);
    if (parent !== undefined) {
      if (typeof parent !== "string" || !/^[a-f0-9]{40}$/i.test(parent))
        return invalid();
      entries = await azureComparison(ctx, parent, sha, false);
    } else {
      // A root commit has no base revision: all its file contents are additions.
      entries = await collect(async (cursor) => {
        const changesUrl = new URL(`commits/${sha}/changes`, ctx.root);
        changesUrl.search = new URLSearchParams({
          "api-version": "7.1",
          top: "100",
          skip: cursor || "0",
        }).toString();
        const changes = list(object((await ctx.get(changesUrl)).data).changes);
        return {
          items: azureFileEntries(changes, undefined, sha),
          next:
            changes.length === 100
              ? String(Number(cursor) + changes.length)
              : null,
        };
      });
    }
  }
  const details: PullDetails = {
    title: `Commit ${sha}`,
    description: message,
    commits: { items: [], truncated: false },
    files: {
      items: entries.items.map((entry) => entry.file),
      truncated: entries.truncated,
    },
    revision: sha,
  };
  return { details, entries: entries.items, ctx, resolveEntry: undefined };
}

export async function readPullSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  onRead?: () => void,
) {
  const stopReads = new AbortController();
  const readSignal = lifetime
    ? AbortSignal.any([lifetime, stopReads.signal])
    : stopReads.signal;
  const ctx = await pullContext(grant, credentials, number, readSignal, onRead);
  const { github, pr, read } = ctx;
  const body = github ? pr.body : pr.description;
  const description = body == null ? "" : text(body);
  const title = text(pr.title);
  const stamp = queueStamp(pr, github);
  if (
    prepared &&
    stamp &&
    prepared.root === ctx.root.href &&
    prepared.details.queueStamp === stamp &&
    description === prepared.details.description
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
  const [commits, entries] = await Promise.all([
    pullCommits(ctx),
    changedFiles(ctx, undefined, patchChars),
  ]).catch((error: unknown) => {
    stopReads.abort();
    throw error;
  });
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
    title,
    description,
    commits,
    files,
    revision: entries.revision,
    queueStamp: stamp,
  };
  return { details, ctx, entries: entries.items };
}

export async function readPullDetails(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
): Promise<PullDetails> {
  return (await readPullSnapshot(grant, credentials, number, lifetime)).details;
}
