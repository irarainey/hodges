import { type FileFinding, findingKindLabels } from "./file-findings";
import type { RiskLevel } from "./risk";

export function emptyFileBreakdown() {
  const byKind: Partial<Record<FileFinding["kind"], number>> = {};
  return {
    risk: { dangerous: 0, risky: 0, medium: 0, low: 0, ok: 0, unrated: 0 },
    byKind,
  };
}

export type FileBreakdown = ReturnType<typeof emptyFileBreakdown>;

export function countFileRating(
  counts: FileBreakdown,
  level: RiskLevel | "unrated",
  findings: readonly FileFinding[],
) {
  counts.risk[level]++;
  for (const { kind } of findings)
    counts.byKind[kind] = (counts.byKind[kind] ?? 0) + 1;
}

export function isFileBreakdown(
  value: unknown,
  reviewed: number,
): value is FileBreakdown {
  if (!value || typeof value !== "object") return false;
  const validCounts = (
    counts: unknown,
    keys: object,
    required: boolean,
  ): counts is Record<string, number> =>
    !!counts &&
    typeof counts === "object" &&
    !Array.isArray(counts) &&
    (!required ||
      Object.keys(keys).every((key) => Object.hasOwn(counts, key))) &&
    Object.entries(counts).every(
      ([key, n]) =>
        Object.hasOwn(keys, key) && Number.isSafeInteger(n) && n >= 0,
    );
  return (
    "risk" in value &&
    validCounts(value.risk, emptyFileBreakdown().risk, true) &&
    Object.values(value.risk).reduce((a, b) => a + b, 0) === reviewed &&
    "byKind" in value &&
    validCounts(value.byKind, findingKindLabels, false) &&
    Object.values(value.byKind).reduce((a, b) => a + b, 0) <= reviewed * 4
  );
}
