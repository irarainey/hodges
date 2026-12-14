import type { FileFinding } from "../review/reports/file-findings";

export interface ChangedDiffLine {
  side: "before" | "after";
  line: number;
  patchIndex: number;
  hunk: number;
}

// Git can suppress the leading space on an empty context line.
export function diffLinePrefix(text: string) {
  return text === "" || text === "\r" ? " " : text[0];
}

// Only lines with a source coordinate may receive a finding. A clipped final
// hunk still has trustworthy coordinates for the lines actually shown.
export function sourceDiffLines(patch: string) {
  const result = new Map<
    number,
    { hunk: number; before?: number; after?: number }
  >();
  let old = 0,
    next = 0,
    oldLeft = 0,
    nextLeft = 0,
    hunk = -1;
  const rows = patch.split("\n");
  if (rows.at(-1) === "") rows.pop();
  for (const [patchIndex, text] of rows.entries()) {
    if (text.startsWith("@@")) {
      oldLeft = nextLeft = 0;
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (!m) continue;
      hunk++;
      old = Number(m[1]);
      next = Number(m[3]);
      const a = Number(m[2] ?? 1),
        b = Number(m[4] ?? 1);
      if (
        Number.isSafeInteger(old + a) &&
        Number.isSafeInteger(next + b) &&
        (!a || old > 0) &&
        (!b || next > 0)
      ) {
        oldLeft = a;
        nextLeft = b;
      }
    } else if (text.startsWith("+") && nextLeft > 0) {
      result.set(patchIndex, { after: next++, hunk });
      nextLeft--;
    } else if (text.startsWith("-") && oldLeft > 0) {
      result.set(patchIndex, { before: old++, hunk });
      oldLeft--;
    } else if (diffLinePrefix(text) === " " && oldLeft > 0 && nextLeft > 0) {
      result.set(patchIndex, { before: old++, after: next++, hunk });
      oldLeft--;
      nextLeft--;
    } else if (text.trimEnd() !== "\\ No newline at end of file") {
      oldLeft = nextLeft = 0;
    }
  }
  return result;
}

export function changedDiffLines(patch: string): ChangedDiffLine[] {
  const changed: ChangedDiffLine[] = [];
  for (const [patchIndex, { before, after, hunk }] of sourceDiffLines(patch)) {
    if (before === undefined && after !== undefined)
      changed.push({ side: "after", line: after, patchIndex, hunk });
    else if (after === undefined && before !== undefined)
      changed.push({ side: "before", line: before, patchIndex, hunk });
  }
  return changed;
}

export function countPatchChanges(patch: string) {
  let count = 0,
    inHunk = false;
  for (let start = 0; start < patch.length; ) {
    if (patch.startsWith("@@ ", start)) inHunk = true;
    else if (inHunk && (patch[start] === "+" || patch[start] === "-")) count++;
    const end = patch.indexOf("\n", start);
    if (end < 0) break;
    start = end + 1;
  }
  return count;
}

export function findingLines(
  changed: ChangedDiffLine[],
  finding: Pick<FileFinding, "side" | "startLine" | "endLine">,
) {
  const { side, startLine, endLine } = finding;
  const lines = changed.filter(
    (row) => row.side === side && row.line >= startLine && row.line <= endLine,
  );
  return lines.length === endLine - startLine + 1 &&
    lines.every(
      (row, i) => row.hunk === lines[0].hunk && row.line === startLine + i,
    )
    ? lines
    : [];
}
