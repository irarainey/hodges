import { diffLinePrefix } from "@workspace/core/diff-lines";

export interface DiffSide {
  start: number;
  count: number;
  text: string;
}
export interface DiffHunk {
  // Ordinal in the patch, including incomplete hunks.
  id: number;
  header: string;
  before: DiffSide;
  after: DiffSide;
}
interface PatchBlock {
  offset: number;
  length: number;
  hunk?: DiffHunk;
}

// A patch is a collection of excerpts, not two complete files. Never join
// separate hunks or treat missing lines in a clipped hunk as deletions.
export function splitHunks(patch: string) {
  const blocks: PatchBlock[] = [];
  let nextId = 0;
  let offset = 0;
  for (const block of patch.split(/^(?=@@ )/m)) {
    const [header, ...lines] = block.split("\n");
    const length = lines.length + (block.endsWith("\n") ? 0 : 1);
    const entry: PatchBlock = { offset, length };
    offset += length;
    if (!block.trim()) continue;
    blocks.push(entry);
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(header);
    if (!match) continue;
    const id = nextId++;
    const before = {
      start: Number(match[1]),
      count: Number(match[2] ?? 1),
      text: "",
    };
    const after = {
      start: Number(match[3]),
      count: Number(match[4] ?? 1),
      text: "",
    };
    let oldLines = 0,
      newLines = 0,
      previous = "",
      valid = true;
    if (lines.at(-1) === "") lines.pop();
    for (const line of lines) {
      if (line.trimEnd() === "\\ No newline at end of file") {
        if (!previous) valid = false;
        if (previous !== "+") before.text = before.text.replace(/\r?\n$/, "");
        if (previous !== "-") after.text = after.text.replace(/\r?\n$/, "");
        previous = "";
        continue;
      }
      previous = diffLinePrefix(line);
      if (![" ", "+", "-"].includes(previous)) {
        valid = false;
        break;
      }
      const text = `${line === "\r" ? line : line.slice(1)}\n`;
      if (previous !== "+") {
        before.text += text;
        oldLines++;
      }
      if (previous !== "-") {
        after.text += text;
        newLines++;
      }
    }
    if (
      valid &&
      Number.isSafeInteger(before.start) &&
      Number.isSafeInteger(after.start) &&
      oldLines === before.count &&
      newLines === after.count &&
      (oldLines || newLines)
    )
      entry.hunk = { id, header, before, after };
  }
  return blocks;
}
