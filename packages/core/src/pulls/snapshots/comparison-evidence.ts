import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import type { FileSummary, PullContext } from "../context";
import type { GithubEvidencePage } from "../github-files";
import { type FileSource, listingStamp } from "../revision";
import type { ProviderFile } from "./patches";

type PageLayout = { lengths: number[]; retained: number };
type PageRange = { number: number; start: number; size: number; more: boolean };
type LoadPage = (page: number) => Promise<GithubEvidencePage>;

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
  function pageLayout(files: FileSummary[]) {
    const layout = ctx.github && scope.get<PageLayout>(repository, pages, kind);
    if (!layout) return;
    let end = 0;
    const ranges = layout.lengths.map((size, i) => {
      const start = end;
      end += size;
      return {
        number: i + 1,
        start,
        size,
        more: i + 1 < layout.lengths.length,
      };
    });
    if (end === files.length) return { ranges, retained: layout.retained };
  }
  async function checkedPage(
    files: FileSummary[],
    range: PageRange,
    load: LoadPage,
  ) {
    const fresh = await load(range.number);
    if (
      fresh.more !== range.more ||
      fresh.entries.length !== range.size ||
      !fresh.entries.every((e, i) => matches(e, files[range.start + i]))
    )
      throw new RepositoryError(
        "The PR changed during this read. Refresh and try again.",
      );
    return fresh;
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
    async readFilePage(
      files: FileSummary[],
      path: string,
      load: LoadPage,
      verify: () => Promise<void>,
    ) {
      const index = files.findIndex((file) => file.path === path);
      if (index < 0) return;
      const layout = pageLayout(files);
      if (!layout) return;
      const range = layout.ranges.find((r) => index < r.start + r.size);
      if (!range) return;
      const page = await checkedPage(files, range, load);
      await verify();
      if (range.start < layout.retained)
        scope.transaction(() => {
          for (const entry of page.entries.slice(
            0,
            layout.retained - range.start,
          ))
            if (!scope.has(repository, kind, entry.file.path))
              scope.set(repository, kind, entry.file.path, entry);
        });
      return page;
    },
    async restore(
      files: FileSummary[],
      load: LoadPage,
      verify: () => Promise<void>,
      verifyCacheHit = false,
    ) {
      const entries = matching(files);
      if (entries.every((e) => e !== undefined)) {
        if (verifyCacheHit) await verify();
        return entries;
      }
      const layout = pageLayout(files);
      if (!layout) return;
      const { ranges, retained } = layout;
      async function fillPage(range: PageRange) {
        const page = entries.slice(range.start, range.start + range.size);
        if (
          page.every((e): e is ProviderFile => e?.githubPage === range.number)
        ) {
          return page;
        }
        return (await checkedPage(files, range, load)).entries;
      }
      const restored: ProviderFile[] = [];
      for (let i = 0; i < ranges.length; i += 3) {
        const batch = await Promise.all(ranges.slice(i, i + 3).map(fillPage));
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
