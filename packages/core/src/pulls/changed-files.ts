import { createHash } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import { incompleteHunk, reviewPatchChars } from "../diff/preview";
import type { RepositoryGrant } from "../repository/address";
import {
  PullDetailError,
  RepositoryError,
  StaleFileDiffError,
} from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import { azureChangeDetails } from "./azure-change-diagnostics";
import { pinnedAzureDiff } from "./azure-diff-cache";
import {
  type FileSummary,
  invalid,
  list,
  object,
  type PullContext,
  pullContext,
  text,
} from "./context";
import { gitlabFiles } from "./gitlab-diffs";
import { collect, hasNextPage, pages } from "./pagination";
import {
  type FileSource,
  fileSource,
  sourceStamp,
  verifySource,
} from "./revision";
import { comparisonEvidence } from "./snapshots/comparison-evidence";
import { displayListing } from "./snapshots/display-listing";
import { savedPatchBody, savePatchBody } from "./snapshots/patch-bodies";
import type { ProviderFile } from "./snapshots/patches";

export function githubFile(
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
            sha: isGitObjectId(row.sha) ? row.sha : undefined,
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
      path: text(row.filename, "change.path"),
      status: text(row.status, "change.status"),
      previousPath:
        typeof row.previous_filename === "string"
          ? row.previous_filename
          : undefined,
    },
  };
}

export function isChangedFilePath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    path.length <= 4096 &&
    !path.includes("\0")
  );
}

export async function githubEvidencePage(ctx: PullContext, page: number) {
  const { data, headers } = await ctx.read("/files", {
    per_page: "100",
    page: String(page),
  });
  const entries = list(data).map((value) => {
    const row = object(value);
    const entry = githubFile(row, page, reviewPatchChars);
    savePatchBody(ctx, entry, row.patch);
    return entry;
  });
  return { entries, more: hasNextPage(headers) };
}

function azureFile(
  change: Record<string, unknown>,
  itemPath: unknown,
): FileSummary {
  const status = text(change.changeType, "change.status");
  const previousPath =
    typeof change.originalPath === "string" ? change.originalPath : undefined;
  // A deletion can have only a base-side path; a rename still needs its destination.
  if (
    itemPath == null &&
    status.trim().toLowerCase() === "delete" &&
    isChangedFilePath(previousPath)
  )
    return { path: previousPath, status };
  return { path: text(itemPath, "change.path"), status, previousPath };
}

export function azureFileEntries(
  rows: unknown,
  before: unknown,
  after: unknown,
  operation: NonNullable<PullDetailError["providerOperation"]>,
) {
  const items: ProviderFile[] = [];
  let changeInPage = 0;
  try {
    for (const row of list(rows, "changes")) {
      changeInPage++;
      const change = object(row, "changes"),
        item = object(change.item, "change.item");
      if (item.isFolder === true || item.gitObjectType === "tree") continue;
      items.push({
        row: {},
        before,
        after,
        file: azureFile(change, item.path),
      });
    }
  } catch (error) {
    if (error instanceof PullDetailError) {
      error.providerOperation = operation;
      if (Array.isArray(rows) && changeInPage > 0) {
        error.azureChange = azureChangeDetails(rows, changeInPage);
      }
    }
    throw error;
  }
  return items;
}

export function azureDiffQuery(
  { root, get }: Pick<PullContext, "root" | "get">,
  baseVersion: string,
  targetVersion: string,
  commonBase: boolean,
) {
  const url = new URL("diffs/commits", root);
  url.search = new URLSearchParams({
    "api-version": "7.1",
    diffCommonCommit: String(commonBase),
    baseVersionType: "commit",
    targetVersionType: "commit",
    baseVersion,
    targetVersion,
    $skip: "0",
    $top: "100",
  }).toString();
  function files(first: unknown, match?: (entry: ProviderFile) => boolean) {
    return collect(async (cursor) => {
      const page = new URL(url);
      if (cursor) page.searchParams.set("$skip", cursor);
      const data = object(cursor ? (await get(page)).data : first, "changes"),
        changes = list(data.changes, "changes");
      return {
        items: azureFileEntries(
          changes,
          commonBase
            ? isGitObjectId(data.commonCommit)
              ? data.commonCommit
              : undefined
            : baseVersion,
          targetVersion,
          "commit-comparison",
        ),
        next:
          data.allChangesIncluded === true ||
          !changes.length ||
          (data.allChangesIncluded !== false && changes.length < 100)
            ? null
            : String(Number(cursor) + changes.length),
      };
    }, match);
  }
  return { url, files };
}

export async function azureComparison(
  ctx: PullContext,
  baseVersion: string,
  targetVersion: string,
  commonBase: boolean,
  match?: (entry: ProviderFile) => boolean,
) {
  const query = azureDiffQuery(ctx, baseVersion, targetVersion, commonBase);
  const cache =
    isGitObjectId(baseVersion) && isGitObjectId(targetVersion)
      ? ctx.immutable
      : undefined;
  return pinnedAzureDiff(query, ctx.get, cache, cache?.signal).files(match);
}

export async function changedFiles(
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
  if (ctx.gitlab) {
    const files = await gitlabFiles(ctx, before, after, {
      selected,
      patchChars,
    });
    return { ...files, revision };
  }
  if (github) {
    const files = await pages(
      ctx,
      "/files",
      (row, page) => {
        const entry = githubFile(
          row,
          page,
          selected && row.filename !== selected ? undefined : patchChars,
        );
        savePatchBody(ctx, entry, row.patch);
        return entry;
      },
      match,
    );
    return { ...files, revision };
  }
  if (!iteration) {
    const files = await azureComparison(
      ctx,
      text(before, "revision.base"),
      text(after, "revision.head"),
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
    const items = azureFileEntries(
      data.changeEntries,
      before,
      after,
      "iteration-changes",
    );
    const skip = data.nextSkip;
    if (
      skip != null &&
      (typeof skip !== "number" || !Number.isSafeInteger(skip) || skip < 0)
    )
      return invalid("pagination");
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
  cache?: CacheScope,
) {
  if (!isChangedFilePath(path))
    throw new RepositoryError("Invalid changed file path.");
  const ctx = await pullContext(
    grant,
    credentials,
    number,
    signal,
    undefined,
    cache,
  );
  const source = await fileSource(ctx);
  signal.throwIfAborted();
  const stamp = bind || ctx.gitlab ? sourceStamp(ctx, source) : undefined;
  return {
    ctx,
    revision: source.revision,
    stamp,
    async relatedEntries() {
      if (!source.revision) return [];
      const listed = displayListing(ctx, source, cache, grant.url, number)
        ?.details?.files;
      const saved =
        listed && !listed.truncated
          ? comparisonEvidence(ctx, source, number)?.all(listed.items)
          : undefined;
      const items =
        saved ?? (await changedFiles(ctx, undefined, 4096, source)).items;
      const current = { ...ctx, pr: object((await ctx.read("")).data) };
      if ((await fileSource(current)).revision !== source.revision)
        throw new StaleFileDiffError();
      return items;
    },
    verify: () => (stamp ? verifySource(ctx, stamp, signal) : undefined),
    async locate(patchChars = reviewPatchChars) {
      const hit = stamp && comparisonEvidence(ctx, source, number)?.one(path);
      if (hit && (!hit.row.clipped || patchChars <= reviewPatchChars))
        return hit;
      if (hit) {
        const full = savedPatchBody(ctx, hit);
        if (full !== undefined)
          return {
            ...hit,
            row: {
              ...hit.row,
              patch: full.slice(0, patchChars + 1),
              clipped: full.length > patchChars + 1,
            },
          };
      }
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
  cache?: CacheScope,
) {
  const lookup = await fileLookup(
    grant,
    credentials,
    number,
    path,
    signal,
    true,
    cache,
  );
  let related: ReturnType<typeof lookup.relatedEntries> | undefined;
  // Review needs the whole selected patch. Other rows on the page retain no patch.
  const entry = await lookup.locate(Infinity);
  if (lookup.ctx.gitlab) await lookup.verify();
  return {
    ctx: lookup.ctx,
    stamp: lookup.stamp,
    entry,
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
    relatedEntries: () => (related ??= lookup.relatedEntries()),
  };
}
