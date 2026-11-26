export interface DiffSide {
  start: number;
  count: number;
  text: string;
}
export interface DiffHunk {
  // Ordinal in the patch, including earlier blocks omitted from the split view.
  id: number;
  before: DiffSide;
  after: DiffSide;
}

// A patch is a collection of excerpts, not two complete files. Never join
// separate hunks or treat missing lines in a clipped hunk as deletions.
export function splitHunks(patch: string) {
  const hunks: DiffHunk[] = [];
  let nextId = 0;
  let incomplete = false;
  for (const block of patch.split(/^(?=@@ )/m)) {
    const [header, ...lines] = block.split("\n");
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(header);
    if (!match) {
      if (block.trim()) incomplete = true;
      continue;
    }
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
      previous = line[0] ?? " ";
      if (![" ", "+", "-"].includes(previous)) {
        valid = false;
        break;
      }
      const text = `${line.slice(1)}\n`;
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
      hunks.push({ id, before, after });
    else incomplete = true;
  }
  return { hunks, incomplete };
}
