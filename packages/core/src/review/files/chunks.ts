import type { FileReport } from "../../contracts/reports";
import { diffLinePrefix } from "../../diff/lines";
import type { ReviewPatch } from "../../diff/patch";
import { reviewPatchChars } from "../../diff/preview";
import { ReviewError } from "../reports/parse";
import {
  isRiskScores,
  overallRisk,
  scorecardAreas,
  scorecardProfile,
} from "../reports/risk";

type Part = Pick<ReviewPatch, "patch" | "segment">;

// Hunk coordinates refer to the original file versions, never to the chunk.
export function fileChunks(source: string): Part[] {
  const parts: Part[] = [];
  let old = 1,
    next = 1,
    oldLeft = 0,
    nextLeft = 0;
  let startOld = 1,
    startNew = 1,
    oldCount = 0,
    newCount = 0;
  let rows: string[] = [],
    bytes = 0,
    inHunk = false;
  const invalid = () =>
    new ReviewError(
      "The complete diff could not be verified. No file rating was assigned.",
    );
  const header = (a: number, b: number, x: number, y: number) =>
    `@@ -${x ? a : a - 1},${x} +${y ? b : b - 1},${y} @@\n`;
  function flush() {
    if (rows.length) {
      parts.push({
        patch: header(startOld, startNew, oldCount, newCount) + rows.join("\n"),
      });
      rows = [];
      bytes = oldCount = newCount = 0;
    }
  }
  const budget = reviewPatchChars - 120;
  for (let cursor = 0; cursor < source.length; ) {
    const nl = source.indexOf("\n", cursor);
    const text = source.slice(cursor, nl < 0 ? source.length : nl);
    cursor = nl < 0 ? source.length : nl + 1;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk) {
      if (oldLeft || nextLeft) throw invalid();
      flush();
      inHunk = true;
      oldLeft = Number(hunk[2] ?? 1);
      nextLeft = Number(hunk[4] ?? 1);
      old = Number(hunk[1]) + (oldLeft ? 0 : 1);
      next = Number(hunk[3]) + (nextLeft ? 0 : 1);
      if (
        !Number.isSafeInteger(old + oldLeft) ||
        !Number.isSafeInteger(next + nextLeft) ||
        old < 1 ||
        next < 1
      )
        throw invalid();
      continue;
    }
    if (!inHunk) {
      if (/^[+-]/.test(text) && !/^(?:--- |\+\+\+ )/.test(text))
        throw invalid();
      continue;
    }
    if (text.trimEnd() === "\\ No newline at end of file") {
      if (rows.length) rows.push(text);
      else if (parts.length) parts[parts.length - 1].patch += `\n${text}`;
      continue;
    }
    const prefix = diffLinePrefix(text);
    if (![" ", "-", "+"].includes(prefix)) throw invalid();
    const a = Number(prefix !== "+"),
      b = Number(prefix !== "-");
    if (oldLeft < a || nextLeft < b) throw invalid();
    const size = Buffer.byteLength(text) + 1;
    if (bytes + size > budget || rows.length >= 797) flush();
    if (size > budget) {
      const line = text.slice(1);
      for (let offset = 0; offset < line.length; ) {
        let end = Math.min(line.length, offset + budget - 1);
        while (Buffer.byteLength(line.slice(offset, end)) > budget - 1)
          end = offset + Math.floor((end - offset) / 2);
        if (end < line.length && /[\uD800-\uDBFF]/u.test(line[end - 1])) end--;
        parts.push({
          patch: header(old, next, a, b) + prefix + line.slice(offset, end),
          segment: { offset, length: line.length },
        });
        offset = end;
      }
    } else {
      if (!rows.length) {
        startOld = old;
        startNew = next;
      }
      rows.push(text);
      bytes += size;
      oldCount += a;
      newCount += b;
    }
    old += a;
    next += b;
    oldLeft -= a;
    nextLeft -= b;
  }
  if (!inHunk || oldLeft || nextLeft) throw invalid();
  flush();
  // Pack adjacent complete hunks into a single bounded assessment.
  const packed: Part[] = [];
  let lines = 0,
    size = 0;
  for (const part of parts) {
    const n = part.patch.split("\n").length,
      chars = Buffer.byteLength(part.patch);
    const last = packed.at(-1);
    if (
      last &&
      !last.segment &&
      !part.segment &&
      lines + n <= 800 &&
      size + 1 + chars <= reviewPatchChars
    ) {
      last.patch += `\n${part.patch}`;
      lines += n;
      size += 1 + chars;
    } else {
      packed.push(part);
      lines = n;
      size = chars;
    }
  }
  if (!packed.length) throw invalid();
  return packed;
}

export function combinedScores(reports: FileReport[]) {
  const profile = scorecardProfile(reports[0].scores);
  if (!reports.every((r) => isRiskScores(r.scores, profile)))
    throw new ReviewError("The chunk scorecards do not match.");
  const scores = { ...reports[0].scores };
  const findings: FileReport["findings"] = [];
  for (const area of Object.keys(scores)) {
    const strongest = reports.reduce((best, report) =>
      (Object.entries(report.scores).find(([key]) => key === area)?.[1].score ??
        -1) >
      (Object.entries(best.scores).find(([key]) => key === area)?.[1].score ??
        -1)
        ? report
        : best,
    );
    const entry = Object.entries(strongest.scores).find(
      ([key]) => key === area,
    );
    if (entry) Object.assign(scores, { [area]: entry[1] });
    const note = strongest.findings.find((f) => f.area === area);
    if (note) findings.push(note);
  }
  const areas = scorecardAreas(scores);
  findings.sort(
    (a, b) =>
      (areas.find((area) => area.key === b.area)?.score ?? 0) -
      (areas.find((area) => area.key === a.area)?.score ?? 0),
  );
  for (const report of reports)
    for (const note of report.findings) {
      if (findings.length >= 3) break;
      if (
        !findings.some(
          (f) =>
            f.area === note.area &&
            f.side === note.side &&
            f.startLine === note.startLine &&
            f.endLine === note.endLine,
        )
      )
        findings.push(note);
    }
  return { scores, findings, level: overallRisk(scores) };
}
