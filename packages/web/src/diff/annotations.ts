import {
  type FileFinding,
  type FileReport,
  findingKindLabels,
} from "@workspace/core/contracts";
import { changedDiffLines, findingLines } from "@workspace/core/diff-lines";
import { scorecardAreas } from "@workspace/core/risk";

export interface DiffAnnotation extends FileFinding {
  id: number;
  hunk: number;
  patchLines: number[];
  location: string;
  title: string;
}

export function patchAnnotations(patch: string, report?: FileReport) {
  const notes: DiffAnnotation[] = [];
  if (!report?.findings.length) return notes;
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
    notes.push({
      ...finding,
      id: notes.length,
      hunk: first.hunk,
      patchLines: lines.map(({ patchIndex }) => patchIndex),
      location: `${side === "before" ? "Before" : "After"} ${range}`,
      title: `${area.score === 4 ? "Dangerous" : "Risky"} · ${findingKindLabels[finding.kind]}`,
    });
  }
  return notes;
}
