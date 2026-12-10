import {
  type FileFinding,
  type FileReport,
  findingKindLabels,
} from "@workspace/core/contracts";
import { changedDiffLines, findingLines } from "@workspace/core/diff-lines";
import type { FilePatch } from "@workspace/core/file-change";
import { scorecardAreas } from "@workspace/core/risk";

export interface DiffAnnotation extends FileFinding {
  id: number;
  total: number;
  hunk: number;
  patchLines: number[];
  location: string;
  title: string;
  copyText: string;
}

export function patchAnnotations(
  {
    patch,
    path,
    previousPath,
  }: Pick<FilePatch, "patch" | "path" | "previousPath">,
  report?: FileReport,
): DiffAnnotation[] {
  if (!report?.findings.length) return [];
  const notes: Omit<DiffAnnotation, "id" | "total">[] = [];
  const changed = changedDiffLines(patch);
  const areas = scorecardAreas(report.scores);
  for (const finding of report.findings) {
    const { side, startLine, endLine } = finding;
    const area = areas.find(({ key }) => key === finding.area);
    if (area?.score !== 3 && area?.score !== 4) continue;
    const lines = findingLines(changed, finding);
    const first = lines[0];
    if (!first) continue;
    const range = startLine === endLine ? startLine : `${startLine}–${endLine}`;
    const sourcePath = side === "before" ? (previousPath ?? path) : path;
    const reference = `${sourcePath}:${startLine}${endLine === startLine ? "" : `-${endLine}`}`;
    const context =
      side === "after"
        ? ""
        : sourcePath === path
          ? " (removed)"
          : ` (removed; now ${path})`;
    notes.push({
      ...finding,
      hunk: first.hunk,
      patchLines: lines.map(({ patchIndex }) => patchIndex),
      location: `${side === "before" ? "Removed" : "After"} ${range}`,
      title: `${area.score === 4 ? "Dangerous" : "Risky"} · ${findingKindLabels[finding.kind]}`,
      copyText: `${reference}${context}\n\n${finding.comment}`,
    });
  }
  return notes
    .sort(
      (a, b) =>
        a.patchLines[a.patchLines.length - 1] -
        b.patchLines[b.patchLines.length - 1],
    )
    .map((note, id) => ({ ...note, id, total: notes.length }));
}
