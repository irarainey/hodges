import type { FileFinding } from "./file-findings";

export interface ChangedDiffLine {
  side: "before" | "after";
  line: number;
  patchIndex: number;
  hunk: number;
}

// Only lines with a source coordinate may receive a finding. A clipped final
// hunk still has trustworthy coordinates for the lines actually shown.
export function changedDiffLines(patch: string): ChangedDiffLine[] {
  const result: ChangedDiffLine[] = [];
  let old = 0,
    next = 0,
    oldLeft = 0,
    nextLeft = 0,
    hunk = -1;
  for (const [patchIndex, text] of patch.split("\n").entries()) {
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
      result.push({ side: "after", line: next++, hunk, patchIndex });
      nextLeft--;
    } else if (text.startsWith("-") && oldLeft > 0) {
      result.push({ side: "before", line: old++, hunk, patchIndex });
      oldLeft--;
    } else if (text.startsWith(" ") && oldLeft > 0 && nextLeft > 0) {
      old++;
      next++;
      oldLeft--;
      nextLeft--;
    } else if (text.trimEnd() !== "\\ No newline at end of file") {
      oldLeft = nextLeft = 0;
    }
  }
  return result;
}

// Label changed lines in place so the model needn't count a long hunk.
export function numberedPatch(patch: string) {
  const lines = patch.split("\n");
  for (const { patchIndex, line } of changedDiffLines(patch)) {
    const text = lines[patchIndex];
    lines[patchIndex] = `${text[0]}${line}: ${text.slice(1)}`;
  }
  return lines.join("\n");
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
