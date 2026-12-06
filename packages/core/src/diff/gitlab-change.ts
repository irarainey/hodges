import { recordHandledException } from "../observability/host-diagnostics";
import { fullPatchReader } from "../pulls/snapshots/full-patches";
import { RepositoryError } from "../repository/errors";
import { gitlabRawFileUrl } from "../repository/gitlab-urls";
import { isPinnedFile } from "../repository/pinned-file";
import {
  maxCompareBytes,
  pinnedBytes,
  relatedFileText,
  withContext,
} from "./file-contents";
import type { FileChange, Selection } from "./patch";
import { boundedPatch, modified, removed } from "./preview";
import type { StreamedText } from "./streamed-patch";

type Version = string | StreamedText;
type Result =
  | { change: FileChange & { fileContext?: string; completePatch?: string } }
  | { before: Version; after: Version };

export async function gitlabChange(
  { ctx, entry, revision }: Pick<Selection, "ctx" | "entry" | "revision">,
  signal: AbortSignal,
  review: boolean,
  refill?: ReturnType<typeof fullPatchReader>,
): Promise<Result> {
  const file = { ...entry.file, revision };
  const { row } = entry;
  const unavailable = (reason: string): Result => ({
    change: { ...file, kind: "unavailable", reason },
  });
  if (typeof row.patch === "string" && row.providerPartial === false) {
    const change = boundedPatch(
      file,
      row.patch,
      false,
      JSON.stringify([entry.before, entry.after, row.patchId]),
      undefined,
      !review,
    );
    if (!review) return { change };
    const context =
      modified(file.status) && isPinnedFile(file.path, entry.after)
        ? await relatedFileText(ctx, file.path, entry.after, signal)
        : undefined;
    const completePatch =
      change.partial && row.clipped
        ? await (refill ?? fullPatchReader(ctx))(entry)
        : row.patch;
    signal.throwIfAborted();
    return {
      change: {
        ...(context === undefined ? change : withContext(change, context)),
        ...(change.partial && { completePatch }),
      },
    };
  }
  if (row.submodule)
    return unavailable("GitLab supplied no complete diff for this submodule.");

  // An omitted/collapsed diff is not evidence. Compare both exact file
  // versions in the connected project, including the old path of a rename.
  async function readSide(
    path: string,
    version: unknown,
  ): Promise<Version | { reason: string }> {
    if (!isPinnedFile(path, version))
      return { reason: "A pinned GitLab file version is unavailable." };
    const url = gitlabRawFileUrl(ctx.root, path, version);
    const open = () => ctx.request(url, undefined, "application/octet-stream");
    const body = await pinnedBytes(
      ctx,
      url,
      maxCompareBytes,
      "application/octet-stream",
    );
    if (!body) return { open };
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
    return { reason: "Binary or non-UTF-8 file; no text diff is available." };
  }
  try {
    const [before, after] = await Promise.all([
      file.status === "added"
        ? ""
        : readSide(file.previousPath ?? file.path, entry.before),
      removed(file.status) ? "" : readSide(file.path, entry.after),
    ]);
    signal.throwIfAborted();
    if (typeof before !== "string" && "reason" in before)
      return unavailable(before.reason);
    if (typeof after !== "string" && "reason" in after)
      return unavailable(after.reason);
    return { before, after };
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof RepositoryError) ||
      ![403, 404].includes(error.status ?? 0)
    )
      throw error;
    recordHandledException("file-diff", error);
    return unavailable(
      "GitLab omitted the complete patch and the connected project cannot supply the file versions needed to compare it.",
    );
  }
}
