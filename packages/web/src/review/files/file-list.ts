import {
  type CachedFileReport,
  countFileRating,
  emptyFileBreakdown,
  type FileReport,
} from "@workspace/core/contracts";
import type { FileSummary } from "@workspace/core/pull-details";
import { isGitObjectId } from "@workspace/core/repositories";
import {
  excludedFileCategory,
  type FileReviewProfile,
  fileReviewProfile,
  highestReviewLevel,
  riskLevelsAscending,
} from "@workspace/core/risk";
import type { FileRiskFilter } from "@workspace/core/workspace-preferences";
import { isTestPath } from "./test-path";

export interface DisplayFileReview extends CachedFileReport {
  retainedAfterFailure?: true;
}
type ReviewRow = {
  file: FileSummary;
  report?: FileReport;
  retainedAfterFailure?: true;
};
export type RankedGroup = { label: string; ranked: ReviewRow[] };

export function rankFilesByRisk(
  files: readonly FileSummary[],
  completed: ReadonlyMap<string, CachedFileReport>,
  visibleFile: (path: string) => DisplayFileReview | undefined,
  selected?: string,
  previous?: readonly { file: FileSummary }[],
) {
  const ranked = files
    .map((file) => {
      const saved = visibleFile(file.path);
      const retainedAfterFailure = saved?.retainedAfterFailure;
      const level =
        !retainedAfterFailure && completed.get(file.path)?.report.level;
      const rank =
        level && level !== "unrated" ? riskLevelsAscending.indexOf(level) : -1;
      return { file, report: saved?.report, rank, retainedAfterFailure };
    })
    .sort((a, b) => b.rank - a.rank);
  if (selected && previous) {
    const slot = previous.findIndex(({ file }) => file.path === selected);
    const index = ranked.findIndex(({ file }) => file.path === selected);
    if (slot >= 0 && index >= 0 && slot !== index)
      ranked.splice(slot, 0, ...ranked.splice(index, 1));
  }
  return ranked;
}

export function filterFilesByRisk(
  groups: RankedGroup[],
  filter: FileRiskFilter,
): RankedGroup[] {
  if (filter === "all") return groups;
  const minimum = riskLevelsAscending.findIndex(
    (level) => filter === `${level}+`,
  );
  return groups.flatMap(({ label, ranked }) => {
    const matches = ranked.filter(({ file, report, retainedAfterFailure }) => {
      const level =
        excludedFileCategory(file.path) || retainedAfterFailure
          ? undefined
          : report?.level;
      if (!level) return filter === "unreviewed";
      return (
        level === filter ||
        (minimum >= 0 &&
          level !== "unrated" &&
          riskLevelsAscending.indexOf(level) >= minimum)
      );
    });
    return matches.length ? [{ label, ranked: matches }] : [];
  });
}

export function fileListWindow(
  groups: RankedGroup[],
  collapsed: readonly string[],
  limit: number,
  selected?: string,
) {
  let total = 0;
  for (const { label, ranked } of groups) {
    if (collapsed.includes(label)) continue;
    if (selected) {
      const index = ranked.findIndex(({ file }) => file.path === selected);
      if (index >= 0) limit = Math.max(limit, total + index + 1);
    }
    total += ranked.length;
  }
  let remaining = limit;
  const visible = [];
  for (const group of groups) {
    if (!remaining && total > limit) break;
    const closed = collapsed.includes(group.label);
    const rows = closed ? [] : group.ranked.slice(0, remaining);
    visible.push({ ...group, collapsed: closed, rows });
    remaining -= rows.length;
  }
  return { groups: visible, shown: Math.min(total, limit), total };
}

export function summariseFileReviews(
  files: readonly FileSummary[],
  completed?: ReadonlyMap<string, DisplayFileReview>,
  head?: string,
) {
  const breakdown = emptyFileBreakdown();
  const currentHead = isGitObjectId(head) ? head.toLowerCase() : undefined;
  let eligible = 0,
    reviewed = 0;
  for (const { path } of files) {
    if (excludedFileCategory(path)) continue;
    eligible++;
    const saved = completed?.get(path);
    if (!saved || saved.retainedAfterFailure) continue;
    const { report } = saved;
    if (
      report.previous &&
      (!currentHead || report.reviewedHead?.toLowerCase() !== currentHead)
    )
      continue;
    reviewed++;
    countFileRating(breakdown, report.level, report.findings);
  }
  const highest = highestReviewLevel(
    [...riskLevelsAscending, "unrated" as const].filter(
      (level) => breakdown.risk[level] > 0,
    ),
  );
  return { eligible, reviewed, highest, ...breakdown };
}

export function nearbyPreviews(rows: readonly ReviewRow[], selected?: string) {
  if (selected) {
    const { next, previous } = adjacentFileReviews(rows, selected);
    const further =
      (next && adjacentFileReviews(rows, next.path).next) ??
      (previous && adjacentFileReviews(rows, previous.path).previous);
    return [next, previous, further].flatMap((row) => (row ? [row.path] : []));
  }
  const eligible = rows.filter(({ file }) => !excludedFileCategory(file.path));
  return [
    ...eligible.filter(({ report }) => report),
    ...eligible.filter(({ report }) => !report),
  ]
    .slice(0, 3)
    .map(({ file }) => file.path);
}

export function adjacentFileReviews(
  rows: readonly ReviewRow[],
  selected: string,
) {
  const index = rows.findIndex(({ file }) => file.path === selected);
  function neighbour(step: -1 | 1) {
    if (index < 0) return;
    for (let i = index + step; i >= 0 && i < rows.length; i += step) {
      const { file, report } = rows[i];
      if (report && !excludedFileCategory(file.path))
        return { path: file.path, index: i };
    }
  }
  return { previous: neighbour(-1), next: neighbour(1) };
}

export function groupChangedFiles(files: readonly FileSummary[]) {
  const groups: Record<
    | FileReviewProfile
    | "tests"
    | NonNullable<ReturnType<typeof excludedFileCategory>>,
    { label: string; files: FileSummary[] }
  > = {
    code: { label: "Code", files: [] },
    tests: { label: "Tests", files: [] },
    configuration: { label: "Configuration", files: [] },
    document: { label: "Documentation", files: [] },
    image: { label: "Images", files: [] },
    data: { label: "Data", files: [] },
    pdf: { label: "PDFs", files: [] },
  };
  for (const file of files) {
    const category =
      excludedFileCategory(file.path) ?? fileReviewProfile(file.path);
    const test =
      (category === "code" || category === "configuration") &&
      isTestPath(file.path);
    groups[test ? "tests" : category].files.push(file);
  }
  return Object.values(groups).filter((group) => group.files.length > 0);
}
