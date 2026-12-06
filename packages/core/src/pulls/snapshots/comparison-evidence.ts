import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import type { FileSummary, PullContext } from "../context";
import { type FileSource, listingStamp } from "../revision";
import type { ProviderFile } from "./patches";

type PageLayout = { lengths: number[]; retained: number };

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
  const pages = "github-comparison-pages-v1";
  function matches(entry: ProviderFile | undefined, file: FileSummary) {
    return (
      entry?.file.path === file.path &&
      entry.file.status === file.status &&
      entry.file.previousPath === file.previousPath
    );
  }
  function matching(files: FileSummary[]) {
    const byPath = new Map(
      scope.values<ProviderFile>(repository, kind).map((e) => [e.file.path, e]),
    );
    return files.map((file) => {
      const entry = byPath.get(file.path);
      return matches(entry, file) ? entry : undefined;
    });
  }
  function save(entries: ProviderFile[], known?: (ProviderFile | undefined)[]) {
    let bytes = 0;
    let retained = 0;
    for (const [i, entry] of entries.entries()) {
      bytes += Buffer.byteLength(JSON.stringify(entry));
      if (bytes > 8 * 1024 * 1024) break;
      retained++;
      if (!known?.[i]) scope.set(repository, kind, entry.file.path, entry);
    }
    if (ctx.github && !known) {
      const lengths: number[] = [];
      for (const { githubPage } of entries) {
        if (!githubPage) return;
        const index = githubPage - 1;
        lengths[index] = (lengths[index] ?? 0) + 1;
      }
      scope.set(repository, pages, kind, {
        lengths,
        retained,
      } satisfies PageLayout);
    }
  }
  return {
    one: (path: string) => scope.get<ProviderFile>(repository, kind, path),
    all(files: FileSummary[]) {
      const entries = matching(files);
      if (entries.every((e) => e !== undefined)) return entries;
    },
    async restore(
      files: FileSummary[],
      load: (
        page: number,
      ) => Promise<{ entries: ProviderFile[]; more: boolean }>,
      verify: () => Promise<void>,
    ) {
      const entries = matching(files);
      if (entries.every((e) => e !== undefined)) return entries;
      const layout =
        ctx.github && scope.get<PageLayout>(repository, pages, kind);
      if (
        !layout ||
        layout.lengths.reduce((n, size) => n + size, 0) !== files.length
      )
        return;
      const { lengths, retained } = layout;
      async function fillPage(pageNumber: number, start: number, size: number) {
        const page = entries.slice(start, start + size);
        if (
          page.every((e): e is ProviderFile => e?.githubPage === pageNumber)
        ) {
          return page;
        }
        const fresh = await load(pageNumber);
        const expectMore = pageNumber < lengths.length;
        if (
          fresh.more !== expectMore ||
          fresh.entries.length !== size ||
          !fresh.entries.every((e, i) => matches(e, files[start + i]))
        )
          throw new RepositoryError(
            "The PR changed during this read. Refresh and try again.",
          );
        return fresh.entries;
      }
      const restored: ProviderFile[] = [];
      let end = 0;
      for (let i = 0; i < lengths.length; i += 3) {
        const batch = await Promise.all(
          lengths.slice(i, i + 3).map((size, j) => {
            const start = end;
            end += size;
            return fillPage(i + j + 1, start, size);
          }),
        );
        for (const page of batch) restored.push(...page);
      }
      // Refilled pages are mutable PR endpoints, unlike the stored evidence.
      await verify();
      if (entries.slice(0, retained).some((entry) => !entry))
        scope.transaction(() => save(restored, entries));
      return restored;
    },
    save,
  };
}
