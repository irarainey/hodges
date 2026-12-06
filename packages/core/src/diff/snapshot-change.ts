import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import { recordHandledException } from "../observability/host-diagnostics";
import { gitlabChangedLines } from "../pulls/gitlab-diffs";
import { fullPatchReader } from "../pulls/snapshots/full-patches";
import { RepositoryError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import { isPinnedFile } from "../repository/pinned-file";
import {
  azureItemText,
  githubContentsUrl,
  githubReviewContext,
  itemUrl,
  matchesBlob,
  maxCompareBytes,
  pinnedBytes,
  sides,
  withContext,
} from "./file-contents";
import { gitlabChange } from "./gitlab-change";
import type { FileChange, Selection } from "./patch";
import { boundedPatch, githubPreview, modified, removed } from "./preview";
import { type StreamedText, streamedPatch } from "./streamed-patch";

function commitSha(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    "sha" in value &&
    isGitObjectId(value.sha)
  )
    return value.sha;
}

export async function snapshotChange(
  { ctx, entry, revision }: Pick<Selection, "ctx" | "entry" | "revision">,
  signal: AbortSignal,
  forReview: boolean | "azure-handoff",
  fullPatch?: ReturnType<typeof fullPatchReader>,
): Promise<
  FileChange & {
    fileContext?: string;
    githubPullPatch?: true;
    contentsDiff?: true;
    completePatch?: string;
  }
> {
  const { row } = entry;
  const file = { ...entry.file, revision };
  const unavailable = (reason: string): FileChange => ({
    ...file,
    kind: "unavailable",
    reason,
  });
  const isModified = modified(file.status);
  let before: string | StreamedText, after: string | StreamedText;
  if (ctx.github) {
    // The blob SHA comes from the same provider file entry as the patch.
    // Never use a mutable branch, renderer input, or a provider download URL.
    const sha = typeof row.sha === "string" ? row.sha : undefined;
    const change = githubPreview(entry, revision, !forReview);
    if (change.kind === "patch" && !row.providerPartial) {
      if (!forReview) return { ...change, githubPullPatch: true };
      const evidence =
        isModified && sha
          ? await githubReviewContext(ctx, sha, change, signal)
          : change;
      if (!change.partial) return evidence;
      const patch = row.clipped
        ? await (fullPatch ?? fullPatchReader(ctx))(entry)
        : row.patch;
      if (typeof patch !== "string")
        return unavailable("The complete text diff is unavailable.");
      return { ...evidence, completePatch: patch };
    }
    const missing =
      change.kind === "unavailable"
        ? change
        : unavailable(
            "GitHub supplied an incomplete diff and the complete change could not be reconstructed.",
          );
    if (!isGitObjectId(sha)) return missing;
    if (row.additions === 0 && row.deletions === 0 && file.status === "renamed")
      return unavailable("Renamed without any changed text lines.");
    try {
      const readText = async (url: URL, blob?: string) => {
        const body = await pinnedBytes(
          ctx,
          url,
          maxCompareBytes,
          "application/vnd.github.raw+json",
          blob,
        );
        if (!body)
          return {
            open: () =>
              ctx.request(url, undefined, "application/vnd.github.raw+json"),
            blob,
          };
        if (blob && !matchesBlob(body, blob))
          throw new RepositoryError(
            "GitHub returned content that does not match the listed blob.",
          );
        if (!body.includes(0)) {
          try {
            return new TextDecoder("utf-8", {
              fatal: true,
              ignoreBOM: true,
            }).decode(body);
          } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            recordHandledException("file-diff", error);
          }
        }
        return {
          reason: "Binary or non-UTF-8 file; no text diff is available.",
        };
      };
      const current = await readText(
        new URL(`git/blobs/${sha}`, ctx.root),
        sha,
      );
      if (typeof current !== "string" && current.reason !== undefined)
        return unavailable(current.reason);
      after = removed(file.status) ? "" : current;
      before = removed(file.status) ? current : "";
      if (isModified) {
        let base = entry.before;
        if (!entry.after) {
          const head = commitSha(ctx.pr.head),
            target = commitSha(ctx.pr.base);
          if (!head || !target) return missing;
          const mergeBase = async () => {
            const { data } = await ctx.get(
              new URL(
                `compare/${target}...${head}?per_page=1&page=2`,
                ctx.root,
              ),
            );
            return data &&
              typeof data === "object" &&
              "merge_base_commit" in data
              ? commitSha(data.merge_base_commit)
              : undefined;
          };
          base = await (ctx.immutable?.read(
            head,
            `merge-base:${target}`,
            mergeBase,
          ) ?? mergeBase());
        }
        const path = file.previousPath ?? file.path;
        if (!isPinnedFile(path, base)) return missing;
        const original = await readText(
          githubContentsUrl(ctx.root, path, base),
        );
        if (typeof original !== "string" && original.reason !== undefined)
          return unavailable(original.reason);
        before = original;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof RepositoryError &&
        [403, 404].includes(error.status ?? 0)
      ) {
        recordHandledException("file-diff", error);
        return unavailable(
          "GitHub omitted the patch and the repository credential cannot read the file versions needed to compare it.",
        );
      }
      throw error;
    }
  } else if (ctx.gitlab) {
    const result = await gitlabChange(
      { ctx, entry, revision },
      signal,
      !!forReview,
      fullPatch,
    );
    if ("change" in result) return result.change;
    ({ before, after } = result);
  } else {
    const flags = file.status
      .toLowerCase()
      .split(",")
      .map((flag) => flag.trim());
    if (flags.includes("rename") && !file.previousPath)
      return unavailable(
        "Azure DevOps did not provide the previous path for this rename.",
      );
    const [original, updated] = await Promise.all(
      sides(file, entry.before, entry.after).map(async (side) => {
        if (!side) return "";
        const url = itemUrl(ctx.root, side.path, side.version, true);
        const item = await azureItemText(
          ctx,
          side.path,
          side.version,
          maxCompareBytes,
        );
        if (typeof item === "string" || !("tooLarge" in item)) return item;
        url.searchParams.set("$format", "octetStream");
        url.searchParams.delete("includeContentMetadata");
        url.searchParams.delete("includeContent");
        return {
          open: async () => {
            const response = await ctx.request(
              url,
              undefined,
              "application/octet-stream",
            );
            if (
              response.headers.get("content-type")?.includes("application/json")
            ) {
              await response.body?.cancel();
              throw new RepositoryError(
                "Azure DevOps did not return the raw file for the streaming comparison.",
              );
            }
            return response;
          },
        };
      }),
    );
    if (typeof original !== "string" && "reason" in original)
      return unavailable(original.reason);
    if (typeof updated !== "string" && "reason" in updated)
      return unavailable(updated.reason);
    before = original;
    after = updated;
  }
  signal.throwIfAborted();
  let patch: string | undefined, identity: string | undefined;
  if (typeof before === "string" && typeof after === "string") {
    if (before === after)
      return unavailable("There are no changed lines of text.");
    let lines = 0;
    for (const text of [before, after]) {
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 10 && ++lines > 160_000) break;
      }
    }
    if (lines <= 160_000)
      patch = createTwoFilesPatch(
        file.previousPath ?? file.path,
        file.path,
        before,
        after,
        undefined,
        undefined,
        {
          context: 3,
          timeout: 150,
          headerOptions: OMIT_HEADERS,
        },
      );
  }
  if (!patch) {
    const streamed = await streamedPatch(before, after, signal);
    if (streamed.reason !== undefined) return unavailable(streamed.reason);
    patch = streamed.patch;
    identity = streamed.identity;
    if (!patch) return unavailable("There are no changed lines of text.");
  }
  if (entry.gitlabDiff?.commit)
    entry.gitlabDiff.lines = gitlabChangedLines(patch);
  const change = boundedPatch(
    file,
    patch,
    false,
    ctx.gitlab
      ? createHash("sha256")
          .update(JSON.stringify([entry.before, entry.after]))
          .update(identity ?? patch)
          .update("\0")
          .update(!identity && typeof after === "string" ? after : "")
          .digest("hex")
      : (identity ??
          (typeof after === "string" && (isModified || ctx.github)
            ? createHash("sha256")
                .update(patch)
                .update("\0")
                .update(after)
                .digest("hex")
            : undefined)),
    undefined,
    !forReview || forReview === "azure-handoff",
  );
  return forReview
    ? {
        ...(isModified && typeof after === "string"
          ? withContext(change, after)
          : change),
        ...((ctx.github || ctx.gitlab) && { contentsDiff: true }),
        ...(change.partial && { completePatch: patch }),
      }
    : change;
}
