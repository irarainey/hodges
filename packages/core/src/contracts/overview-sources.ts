import { readChangedRange } from "../diff/lines";
import { isChangedFilePath } from "../pulls/changed-file-path";
import { isOverviewCountNotice } from "../review/reports/overview-opening";
import { isReviewProse } from "../review/reports/prose";

export interface OverviewStep {
  path: string;
  label: string;
  hunk?: string;
  line?: string;
}

export interface OverviewSources {
  revision: string;
  sections: { paths: string[]; steps?: OverviewStep[] }[];
}

export const maxSourceSteps = 32;

let sentences: Intl.Segmenter | undefined;
export function sourceExcerpt(summary?: string) {
  const first = summary
    ?.split("\n")
    .find((line) => line.trim())
    ?.replace(/^- /u, "");
  if (!first) return;
  sentences ??= new Intl.Segmenter("en", { granularity: "sentence" });
  return sentences.segment(first).containing(0)?.segment.trim();
}

function isSourceLabel(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 160 &&
    value.trim() === value &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) &&
    isReviewProse(value)
  );
}

export function sourceRange(header: string, line?: string) {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$/u.exec(header);
  if (!match) return;
  const before = Number(match[1]),
    oldCount = Number(match[2] ?? 1);
  const after = Number(match[3]),
    newCount = Number(match[4] ?? 1);
  if (
    !Number.isSafeInteger(before + oldCount) ||
    !Number.isSafeInteger(after + newCount) ||
    (oldCount && !before) ||
    (newCount && !after) ||
    !(oldCount || newCount)
  )
    return;
  if (line !== undefined) {
    const range = readChangedRange(line);
    if (!range) return;
    const added = range.side === "after";
    const start = added ? after : before;
    if (
      range.startLine < start ||
      range.endLine >= start + (added ? newCount : oldCount)
    )
      return;
    return {
      side: added ? "After" : "Before",
      start: range.startLine,
      end: range.endLine,
    };
  }
  return newCount
    ? { side: "After", start: after, end: after + newCount - 1 }
    : { side: "Before", start: before, end: before + oldCount - 1 };
}

export function validSourceStep(
  step: unknown,
  paths: Set<string>,
  seen: Set<string>,
): step is OverviewStep {
  if (!step || typeof step !== "object") return false;
  const { path, label, hunk, line } = step as Record<string, unknown>;
  if (typeof path !== "string" || !paths.has(path) || !isSourceLabel(label))
    return false;
  if (line !== undefined && (typeof line !== "string" || !hunk)) return false;
  if (
    hunk !== undefined &&
    (typeof hunk !== "string" || !sourceRange(hunk, line))
  )
    return false;
  const key = JSON.stringify([path, hunk, line]);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

function validSection(section: unknown) {
  if (!section || typeof section !== "object") return false;
  const { paths, steps } = section as Record<string, unknown>;
  if (!Array.isArray(paths) || !paths.length || !paths.every(isChangedFilePath))
    return false;
  const listed = new Set(paths);
  if (listed.size !== paths.length) return false;
  if (steps === undefined) return true;
  const seen = new Set<string>();
  return (
    Array.isArray(steps) &&
    steps.length > 0 &&
    steps.length <= maxSourceSteps &&
    steps.every((step) => validSourceStep(step, listed, seen))
  );
}

export function splitOverviewSummary(summary: string) {
  const sections = summary.split(/(?=^### )/mu);
  const opening =
    sections.length > 1 && isOverviewCountNotice(sections[0].trim())
      ? sections.shift()
      : undefined;
  return { opening, sections };
}

export function isOverviewSources(
  value: unknown,
  summary: string,
): value is OverviewSources {
  if (!value || typeof value !== "object") return false;
  const { revision, sections } = value as Record<string, unknown>;
  return (
    typeof revision === "string" &&
    revision.length > 0 &&
    revision.length <= 4096 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(revision) &&
    Array.isArray(sections) &&
    sections.length === splitOverviewSummary(summary).sections.length &&
    sections.every(validSection)
  );
}
