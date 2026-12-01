import { createHash } from "node:crypto";
import type { Credentials } from "./contracts";
import {
  incompleteHunk,
  reviewPatchChars,
  seedGithubPreviews,
} from "./file-preview";
import {
  azureApprovers,
  githubCountedComments,
  pullFeedbackReader,
} from "./pull-feedback";
import { githubLastPage, readQueueItem } from "./pull-queue";
import {
  type PullFeedback,
  type QueueRating,
  queueStamp,
  RepositoryError,
  type RepositoryGrant,
  repositoryReader,
  StaleFileDiffError,
  validatePullNumber,
} from "./repositories";
import { recordReviewMetric } from "./review-metrics";
import {
  deferredEntryReader,
  type ProviderFile,
  retainPatches,
} from "./snapshot-patches";
import type { CacheScope } from "./sqlite-store";

export { reviewPatchChars };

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
  headCommit?: string;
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

export async function pullContext(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  onRead = () => recordReviewMetric("sourceReads"),
) {
  validatePullNumber(number);
  lifetime?.throwIfAborted();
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
  lifetime?.throwIfAborted();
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
            sha:
              typeof row.sha === "string" && /^[0-9a-f]{40}$/i.test(row.sha)
                ? row.sha
                : undefined,
            patch:
              typeof row.patch === "string"
                ? row.patch.slice(0, patchChars + 1)
                : undefined,
            patchId:
              typeof row.patch === "string" &&
              row.patch.length > reviewPatchChars
                ? createHash("sha256").update(row.patch).digest("hex")
                : undefined,
            clipped:
              typeof row.patch === "string" &&
              row.patch.length > patchChars + 1,
            providerPartial:
              typeof row.patch === "string" &&
              (incompleteHunk(row.patch) ||
                (typeof row.additions === "number" &&
                  (row.patch.match(/^\+/gm)?.length ?? 0) < row.additions) ||
                (typeof row.deletions === "number" &&
                  (row.patch.match(/^-/gm)?.length ?? 0) < row.deletions)),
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

interface FileSource {
  before?: unknown;
  after?: unknown;
  iteration?: number;
  revision?: string;
}

export async function fileSource({
  github,
  pr,
  read,
}: PullContext): Promise<FileSource> {
  if (github || pr.supportsIterations === false) {
    const before = github
      ? isRecord(pr.base) && pr.base.sha
      : text(object(pr.lastMergeTargetCommit).commitId);
    const after = github
      ? isRecord(pr.head) && pr.head.sha
      : text(object(pr.lastMergeSourceCommit).commitId);
    return { before, after, revision: revision(after, before) };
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
  return {
    before,
    after,
    iteration: latest,
    revision: revision(after, before) ?? JSON.stringify(["iteration", latest]),
  };
}

export function descriptionKey({ revision, title, description }: PullDetails) {
  if (!revision || !description.trim()) return;
  return createHash("sha256")
    .update(JSON.stringify([revision, title, description]))
    .digest("hex");
}

export async function verifyDescriptionSource(
  ctx: PullContext,
  details: PullDetails,
  signal: AbortSignal,
) {
  const pr = object((await ctx.read("")).data);
  if (
    pr.title !== details.title ||
    (pr[ctx.github ? "body" : "description"] ?? "") !== details.description ||
    queueStamp(pr, ctx.github) !== details.queueStamp ||
    (await fileSource({ ...ctx, pr })).revision !== details.revision
  )
    throw new RepositoryError(
      "The PR changed while it was being reviewed. Refresh and review the new revision.",
    );
  signal.throwIfAborted();
}

// Do not bind durable data to a branch name, an incomplete revision, or an
// Azure PR's possibly lagging lastMergeSourceCommit alone.
function sourceStamp(ctx: PullContext, source: FileSource) {
  const { pr, github } = ctx;
  if (
    ![source.before, source.after].every(
      (v) => typeof v === "string" && /^[a-f0-9]{40}$/iu.test(v),
    )
  )
    return;
  if (
    !github &&
    source.iteration &&
    (!isRecord(pr.lastMergeSourceCommit) ||
      pr.lastMergeSourceCommit.commitId !== source.after)
  )
    return;
  return createHash("sha256")
    .update(
      JSON.stringify([
        ctx.root.href,
        github ? pr.number : pr.pullRequestId,
        github && isRecord(pr.base) && isRecord(pr.base.repo)
          ? pr.base.repo.id
          : undefined,
        source.revision,
        source.iteration,
        queueStamp(pr, github),
        github ? pr.body : pr.description,
        github ? pr.updated_at : pr.status,
        pr.commits,
        pr.changed_files,
      ]),
    )
    .digest("hex");
}

async function verifySource(
  ctx: PullContext,
  stamp: string,
  signal: AbortSignal,
) {
  const current = { ...ctx, pr: object((await ctx.read("")).data) };
  if (sourceStamp(current, await fileSource(current)) !== stamp)
    throw new RepositoryError(
      "The PR changed during this read. Refresh and try again.",
    );
  signal.throwIfAborted();
}

async function changedFiles(
  ctx: PullContext,
  selected?: string,
  patchChars?: number,
  source?: FileSource,
) {
  const { github, read } = ctx;
  const { before, after, iteration, revision } =
    source ?? (await fileSource(ctx));
  const match =
    selected === undefined
      ? undefined
      : (entry: ProviderFile) => entry.file.path === selected;
  if (github) {
    const files = await pages(
      ctx,
      "/files",
      (row, page) =>
        githubFile(
          row,
          page,
          selected && row.filename !== selected ? undefined : patchChars,
        ),
      match,
    );
    return { ...files, revision };
  }
  if (!iteration) {
    const files = await azureComparison(
      ctx,
      text(before),
      text(after),
      true,
      match,
    );
    return { ...files, revision };
  }
  const files = await collect(async (cursor) => {
    const data = object(
      (
        await read(`/iterations/${iteration}/changes`, {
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
  return { ...files, revision };
}

export async function fileLookup(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
  bind: boolean,
) {
  if (
    typeof path !== "string" ||
    !path.length ||
    path.length > 4096 ||
    path.includes("\0")
  )
    throw new RepositoryError("Invalid changed file path.");
  const ctx = await pullContext(grant, credentials, number, signal);
  const source = await fileSource(ctx);
  signal.throwIfAborted();
  const stamp = bind ? sourceStamp(ctx, source) : undefined;
  return {
    ctx,
    revision: source.revision,
    stamp,
    async relatedEntries() {
      if (!source.revision) return [];
      const { items } = await changedFiles(ctx, undefined, 4096, source);
      const current = { ...ctx, pr: object((await ctx.read("")).data) };
      if ((await fileSource(current)).revision !== source.revision)
        throw new StaleFileDiffError();
      return items;
    },
    verify: () => (stamp ? verifySource(ctx, stamp, signal) : undefined),
    async locate(patchChars = reviewPatchChars) {
      const files = await changedFiles(ctx, path, patchChars, source);
      const [entry] = files.items;
      if (!entry)
        throw new StaleFileDiffError(
          "This file is not listed in the selected pull request. Refresh its details.",
        );
      return entry;
    },
  };
}

export async function selectedFile(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
) {
  const lookup = await fileLookup(
    grant,
    credentials,
    number,
    path,
    signal,
    false,
  );
  return {
    ctx: lookup.ctx,
    entry: await lookup.locate(),
    revision: lookup.revision,
    verifyRevision: async () => {
      if (!lookup.revision) return;
      const current = {
        ...lookup.ctx,
        pr: object((await lookup.ctx.read("")).data),
      };
      if ((await fileSource(current)).revision !== lookup.revision)
        throw new StaleFileDiffError();
      signal.throwIfAborted();
    },
    relatedEntries: lookup.relatedEntries,
  };
}

// Validate a replacement before disturbing the current grant. A newer
// connection attempt or removal must win even if validation finishes late.
export class PendingRepositoryConnections {
  private readonly attempts = new Map<string, AbortController>();

  cancel(url: string) {
    this.attempts.get(url)?.abort();
  }

  async connect(
    url: string,
    lifetime: AbortSignal,
    validate: (signal: AbortSignal) => Promise<unknown>,
    save: () => void | Promise<void>,
  ) {
    this.cancel(url);
    const attempt = new AbortController();
    this.attempts.set(url, attempt);
    const signal = AbortSignal.any([lifetime, attempt.signal]);
    try {
      await validate(signal);
      signal.throwIfAborted();
      await save();
      signal.throwIfAborted();
    } catch (error) {
      if (attempt.signal.aborted)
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
type PreparedSnapshot = {
  details: PullDetails;
  entries: ProviderFile[];
  deferred: ReturnType<typeof retainPatches>;
  root: string;
  reads: number;
};
const maxSnapshotChars = 2_000_000;

function metadataChars(details: PullDetails) {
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

// A one-use handoff between details and review, never a long-lived diff cache.
export class PreparedPulls {
  constructor(private readonly cache?: CacheScope) {}
  private generation = 0;
  private pending?: {
    id: string;
    url: string;
    number: number;
    expires: number;
    data: PreparedSnapshot;
  };
  private expiry?: ReturnType<typeof setTimeout>;
  clear() {
    this.generation++;
    clearTimeout(this.expiry);
    this.expiry = undefined;
    this.pending = undefined;
  }
  async open(
    grant: RepositoryGrant,
    credentials: Credentials,
    number: number,
    signal: AbortSignal,
  ): Promise<{
    details: PullDetails;
    feedback: PullFeedback;
    snapshot?: string;
  }> {
    this.clear();
    const generation = this.generation;
    let reads = 0;
    const { details, entries, ctx, displayOnly } = await loadSnapshot(
      grant,
      credentials,
      number,
      signal,
      reviewPatchChars,
      undefined,
      () => {
        reads++;
      },
      this.cache,
    );
    signal.throwIfAborted();
    const feedback = await pullFeedbackReader(ctx, ctx.root, signal)(
      number,
      azureApprovers(ctx.pr),
      githubCountedComments(ctx.pr),
    );
    signal.throwIfAborted();
    const display = { details, feedback };
    if (displayOnly || generation !== this.generation) return display;
    const remaining = maxSnapshotChars - metadataChars(details);
    const base = ctx.github ? ctx.pr.base : ctx.pr.lastMergeTargetCommit;
    if (
      !details.queueStamp ||
      !isRecord(base) ||
      typeof base[ctx.github ? "sha" : "commitId"] !== "string" ||
      remaining < 0
    )
      return display;
    const deferred = retainPatches(entries, remaining);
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
    return { ...display, snapshot: id };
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

async function pullCommits(
  ctx: PullContext,
): Promise<DetailList<CommitSummary>> {
  function summary(
    id: unknown,
    message: unknown,
    commit: Record<string, unknown>,
  ) {
    let time = -Infinity;
    for (const actor of [commit.committer, commit.author]) {
      if (!isRecord(actor) || typeof actor.date !== "string") continue;
      const parsed = Date.parse(actor.date);
      if (Number.isFinite(parsed)) {
        time = parsed;
        break;
      }
    }
    return { id: text(id), message: text(message), time };
  }
  const { items, truncated } = ctx.github
    ? await pages(ctx, "/commits", (row) => {
        const commit = object(row.commit);
        return summary(row.sha, commit.message, commit);
      })
    : await collect(async (cursor) => {
        const { data, headers } = await ctx.read("/commits", {
          $top: "100",
          ...(cursor && { continuationToken: cursor }),
        });
        const items = list(object(data).value).map((value) => {
          const row = object(value);
          return summary(row.commitId, row.comment, row);
        });
        return { items, next: headers.get("x-ms-continuationtoken") || null };
      });
  // GitHub lists PR commits oldest first. Break ties (including missing
  // dates) in newest-first provider order, after collecting every page.
  if (ctx.github) items.reverse();
  items.sort((a, b) => (a.time === b.time ? 0 : b.time - a.time));
  return {
    items: items.map(({ id, message }) => ({ id, message })),
    truncated,
  };
}

export async function readCommitSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  sha: string,
  signal: AbortSignal,
) {
  const ctx = await pullContext(grant, credentials, number, signal);
  const source = await fileSource(ctx);
  if (source.after !== sha)
    throw new RepositoryError(
      "Only the current head commit can be reviewed. Refresh the pull request details.",
    );
  const url = new URL(`commits/${sha}`, ctx.root);
  let message = "";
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
      if (page === 1) message = text(object(row.commit).message);
      return {
        items: list(row.files).map((file) => ({
          ...githubFile(object(file), page, reviewPatchChars),
          before: Array.isArray(row.parents)
            ? object(row.parents[0] ?? {}).sha
            : undefined,
          after: sha,
        })),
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
  async function verifyHead() {
    const current = { ...ctx, pr: object((await ctx.read("")).data) };
    const now = await fileSource(current);
    if (
      now.after !== sha ||
      now.revision !== source.revision ||
      queueStamp(current.pr, ctx.github) !== queueStamp(ctx.pr, ctx.github)
    )
      throw new RepositoryError(
        "The PR changed during the commit review. Refresh and review the new head.",
      );
  }
  return {
    details,
    entries: entries.items,
    ctx,
    resolveEntry: undefined,
    prRevision: source.revision,
    verifyHead,
  };
}

async function loadSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  onRead?: () => void,
  cache?: CacheScope,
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
  const source = await fileSource(ctx);
  readSignal.throwIfAborted();
  if (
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
  const cacheKind = "pr-details-v3";
  const key = String(number);
  if (binding) {
    const hit = cache?.get<{ binding: string; details: PullDetails }>(
      grant.url,
      cacheKind,
      key,
    );
    if (hit?.binding === binding)
      return { details: hit.details, ctx, entries: [], displayOnly: true };
  }
  const [commits, entries] = await Promise.all([
    pullCommits(ctx),
    changedFiles(ctx, undefined, patchChars, source),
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
    ...(typeof source.after === "string" &&
      /^[a-f0-9]{40}$/i.test(source.after) && { headCommit: source.after }),
    title,
    description,
    commits,
    files,
    revision: entries.revision,
    queueStamp: stamp,
  };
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
      cache.set(grant.url, cacheKind, key, { binding, details });
      if (github && patchChars === reviewPatchChars)
        seedGithubPreviews(
          cache,
          grant.url,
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
export function readPullSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  patchChars?: number,
  prepared?: PreparedSnapshot,
  onRead?: () => void,
) {
  return loadSnapshot(
    grant,
    credentials,
    number,
    lifetime,
    patchChars,
    prepared,
    onRead,
  );
}

export async function readPullDetails(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
): Promise<PullDetails> {
  return (await readPullSnapshot(grant, credentials, number, lifetime)).details;
}
