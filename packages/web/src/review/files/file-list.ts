import type {
  CachedFileReport,
  FileFinding,
  FileReport,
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
import { isTestPath } from "./test-path";

type ReviewRow = { file: FileSummary; report?: FileReport };
export type RankedGroup = { label: string; ranked: ReviewRow[] };

export function summariseFileReviews(
  files: readonly FileSummary[],
  completed?: ReadonlyMap<string, CachedFileReport>,
  head?: string,
) {
  const risk = { dangerous: 0, risky: 0, medium: 0, low: 0, ok: 0, unrated: 0 };
  const byKind = new Map<FileFinding["kind"], number>();
  const currentHead = isGitObjectId(head) ? head.toLowerCase() : undefined;
  let eligible = 0,
    reviewed = 0,
    notes = 0;
  for (const { path } of files) {
    if (excludedFileCategory(path)) continue;
    eligible++;
    const report = completed?.get(path)?.report;
    if (!report) continue;
    if (
      report.previous &&
      (!currentHead || report.reviewedHead?.toLowerCase() !== currentHead)
    )
      continue;
    reviewed++;
    risk[report.level]++;
    for (const { kind } of report.findings) {
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
      notes++;
    }
  }
  const highest = highestReviewLevel(
    [...riskLevelsAscending, "unrated" as const].filter(
      (level) => risk[level] > 0,
    ),
  );
  return { eligible, reviewed, risk, highest, notes, byKind };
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
