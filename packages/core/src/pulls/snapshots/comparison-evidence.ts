import { isGitObjectId } from "../../repository/object-id";
import type { FileSummary, PullContext } from "../context";
import { type FileSource, listingStamp } from "../revision";
import type { ProviderFile } from "./patches";

// Separate from display rows: only host-read, revision-verified provider
// evidence can supply a file/whole-PR review. Missing rows may have expired.
export function comparisonEvidence(
  ctx: PullContext,
  source: FileSource,
  number: number,
) {
  const cache = ctx.immutable;
  if (
    !cache ||
    (!ctx.github && !source.iteration) ||
    !isGitObjectId(source.after) ||
    !isGitObjectId(source.before)
  )
    return;
  const kind = JSON.stringify([
    "comparison-file-v1",
    number,
    listingStamp(ctx, source),
  ]);
  const { scope, repository } = cache;
  return {
    one: (path: string) => scope.get<ProviderFile>(repository, kind, path),
    all(files: FileSummary[]) {
      const byPath = new Map(
        scope
          .values<ProviderFile>(repository, kind)
          .map((e) => [e.file.path, e]),
      );
      const entries: ProviderFile[] = [];
      for (const file of files) {
        const entry = byPath.get(file.path);
        if (
          !entry ||
          entry.file.status !== file.status ||
          entry.file.previousPath !== file.previousPath
        )
          return;
        entries.push(entry);
      }
      return entries;
    },
    save(entries: ProviderFile[]) {
      let bytes = 0;
      for (const entry of entries) {
        bytes += Buffer.byteLength(JSON.stringify(entry));
        if (bytes > 8 * 1024 * 1024) break;
        scope.set(repository, kind, entry.file.path, entry);
      }
    },
  };
}
