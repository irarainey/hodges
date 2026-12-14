import type { FileReport } from "../../contracts/reports";
import { diffLinePrefix } from "../../diff/lines";
import type { ReviewPatch } from "../../diff/patch";
import { ReviewError } from "../reports/parse";
import {
  isRiskScores,
  overallRisk,
  scorecardAreas,
  scorecardProfile,
} from "../reports/risk";

type Part = Pick<ReviewPatch, "patch" | "segment">;

const maxBytes = 48_000;
const maxLines = 1_600;

function fitsBlock(patch: string) {
  return (
    Buffer.byteLength(patch) <= maxBytes &&
    patch.split("\n").length - Number(patch.endsWith("\n")) <= maxLines
  );
}

function fragmentEnd(line: string, start: number, budget: number) {
  let end = Math.min(line.length, start + budget);
  if (Buffer.byteLength(line.slice(start, end)) > budget) {
    let low = start;
    while (low < end) {
      const mid = Math.ceil((low + end) / 2);
      if (Buffer.byteLength(line.slice(start, mid)) <= budget) low = mid;
      else end = mid - 1;
    }
  }
  return end < line.length && /[\uD800-\uDBFF]/u.test(line[end - 1])
    ? end - 1
    : end;
}

export function fileReviewParts(change: ReviewPatch, completePatch?: string) {
  if (!change.partial && fitsBlock(change.patch))
    return [{ patch: change.patch }];
  const source = change.partial ? completePatch : change.patch;
  if (!source)
    throw new ReviewError(
      "The complete diff is unavailable. No file rating was assigned.",
    );
  return fileChunks(source);
}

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
    const prefix = diffLinePrefix(text);
    if (![" ", "-", "+"].includes(prefix)) throw invalid();
    const a = Number(prefix !== "+"),
      b = Number(prefix !== "-");
    if (oldLeft < a || nextLeft < b) throw invalid();
    // Keep an end-of-file marker with its line, including on the last fragment.
    let marker = "";
    if (source[cursor] === "\\") {
      const end = source.indexOf("\n", cursor);
      marker = source.slice(cursor, end < 0 ? source.length : end);
      if (!/^\\ No newline at end of file\r?$/.test(marker)) throw invalid();
      cursor = end < 0 ? source.length : end + 1;
    }
    const rowCount = marker ? 2 : 1;
    const markerBytes = marker ? 1 + marker.length : 0;
    const size = Buffer.byteLength(text) + markerBytes;
    if (
      rows.length &&
      (1 + rows.length + rowCount > maxLines ||
        header(startOld, startNew, oldCount + a, newCount + b).length +
          bytes +
          1 +
          size >
          maxBytes)
    )
      flush();
    const lineHeader = header(old, next, a, b);
    if (lineHeader.length + size > maxBytes) {
      const line = text.slice(1);
      const budget = maxBytes - lineHeader.length - 1 - markerBytes;
      for (let offset = 0; offset < line.length; ) {
        const end = fragmentEnd(line, offset, budget);
        parts.push({
          patch:
            lineHeader +
            prefix +
            line.slice(offset, end) +
            (marker && end === line.length ? `\n${marker}` : ""),
          segment: { offset, length: line.length },
        });
        offset = end;
      }
    } else {
      if (!rows.length) {
        startOld = old;
        startNew = next;
      }
      bytes += size + Number(rows.length > 0);
      rows.push(text);
      if (marker) rows.push(marker);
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
  if (!parts.length) throw invalid();
  if (fitsBlock(source)) return [{ patch: source }];
  const modes = /^old mode [0-7]{6}\nnew mode [0-7]{6}(?=\n)/.exec(source);
  if (modes) parts.unshift({ patch: modes[0] });
  // Pack adjacent complete hunks into a single bounded assessment.
  const packed: Part[] = [];
  let lines = 0,
    size = 0;
  for (const part of parts) {
    const n = part.patch.split("\n").length,
      partBytes = Buffer.byteLength(part.patch);
    const last = packed.at(-1);
    if (
      last &&
      !last.segment &&
      !part.segment &&
      lines + n <= maxLines &&
      size + 1 + partBytes <= maxBytes
    ) {
      last.patch += `\n${part.patch}`;
      lines += n;
      size += 1 + partBytes;
    } else {
      packed.push(part);
      lines = n;
      size = partBytes;
    }
  }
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
