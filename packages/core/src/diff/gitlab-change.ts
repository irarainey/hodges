import { createHash } from "node:crypto";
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
  | {
      change: FileChange & {
        fileContext?: string;
        completePatch?: string;
        contentsDiff?: true;
      };
    }
  | { before: Version; after: Version };

async function sameContents(
  a: Buffer | StreamedText,
  b: Buffer | StreamedText,
  signal: AbortSignal,
) {
  // Only versions exceeding the same byte limit are streamed.
  if (Buffer.isBuffer(a)) return Buffer.isBuffer(b) && a.equals(b);
  if (Buffer.isBuffer(b)) return false;
  async function digest(side: StreamedText) {
    const hash = createHash("sha256");
    const { body } = await side.open();
    if (!body) throw new RepositoryError("GitLab returned no file content.");
    await body.pipeTo(
      new WritableStream({
        write(bytes) {
          hash.update(bytes);
        },
      }),
      { signal },
    );
    return hash.digest("hex");
  }
  const [before, after] = await Promise.all([digest(a), digest(b)]);
  return before === after;
}

function textVersion(side: Buffer | StreamedText) {
  if (!Buffer.isBuffer(side)) return side;
  if (!side.includes(0)) {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        side,
      );
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      recordHandledException("file-diff", error);
    }
  }
}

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
  if (file.status === "renamed" && !file.previousPath)
    return unavailable(
      "GitLab did not provide the previous path for this rename.",
    );

  // An omitted/collapsed diff is not evidence. Compare both exact file
  // versions in the connected project, including the old path of a rename.
  async function readSide(
    path: string,
    version: unknown,
  ): Promise<Buffer | StreamedText | undefined> {
    if (!isPinnedFile(path, version)) return;
    const url = gitlabRawFileUrl(ctx.root, path, version);
    const open = () => ctx.request(url, undefined, "application/octet-stream");
    const body = await pinnedBytes(
      ctx,
      url,
      maxCompareBytes,
      "application/octet-stream",
    );
    return body ?? { open };
  }
  try {
    const [original, updated] = await Promise.all([
      file.status === "added"
        ? Buffer.alloc(0)
        : readSide(file.previousPath ?? file.path, entry.before),
      removed(file.status) ? Buffer.alloc(0) : readSide(file.path, entry.after),
    ]);
    signal.throwIfAborted();
    if (!original || !updated)
      return unavailable("A pinned GitLab file version is unavailable.");
    if (
      file.status === "renamed" &&
      file.previousPath &&
      file.previousPath !== file.path &&
      (await sameContents(original, updated, signal))
    ) {
      signal.throwIfAborted();
      const patch = [
        ...(typeof row.modeChange === "string" ? [row.modeChange] : []),
        "similarity index 100%",
        `rename from ${file.previousPath}`,
        `rename to ${file.path}`,
      ].join("\n");
      return {
        change: {
          ...boundedPatch(
            file,
            patch,
            false,
            JSON.stringify([entry.before, entry.after]),
          ),
          contentsDiff: true,
        },
      };
    }
    const before = textVersion(original),
      after = textVersion(updated);
    if (before === undefined || after === undefined)
      return unavailable(
        "Binary or non-UTF-8 file; no text diff is available.",
      );
    return { before, after };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof RepositoryError && error.status === 206)
      return unavailable(error.message);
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
