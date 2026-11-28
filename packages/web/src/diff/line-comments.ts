import type { sourceDiffLines } from "@workspace/core/diff-lines";
import type { DiffLineRange } from "@workspace/core/repositories";
import type { DiffSide } from "./hunks";

export interface CommentMenuRequest {
  location: DiffLineRange;
  x: number;
  y: number;
}

export function unifiedLocation(
  lines: ReturnType<typeof sourceDiffLines>,
  first: number,
  last: number,
): DiffLineRange | undefined {
  const a = lines.get(first),
    b = lines.get(last);
  if (!a || !b || a.hunk !== b.hunk || last < first) return;
  // A unified replacement interleaves old and new rows. Link the surviving
  // rows in the new file, rather than counting deleted rows as new lines.
  let start: number | undefined, end: number | undefined;
  for (let i = first; i <= last; i++) {
    const after = lines.get(i)?.after;
    if (after === undefined) continue;
    start ??= after;
    end = after;
  }
  if (start !== undefined && end !== undefined)
    return { side: "after", start, end };
  if (a.before !== undefined && b.before !== undefined)
    return { side: "before", start: a.before, end: b.before };
}

export function preferUpdatedContext(
  lines: ReturnType<typeof sourceDiffLines>,
  location: DiffLineRange,
): DiffLineRange {
  if (location.side === "after") return location;
  let start: number | undefined,
    count = 0;
  for (const { before, after } of lines.values()) {
    if (
      before === undefined ||
      before < location.start ||
      before > location.end
    )
      continue;
    if (after === undefined) return location; // No surviving line to link to.
    start ??= after;
    if (after !== start + count) return location;
    count++;
  }
  return start !== undefined && count === location.end - location.start + 1
    ? { side: "after", start, end: start + count - 1 }
    : location;
}

export function splitLocation(
  side: DiffLineRange["side"],
  source: DiffSide,
  clicked: number,
  selection: {
    startLineNumber: number;
    endLineNumber: number;
    endColumn: number;
  } | null,
): DiffLineRange | undefined {
  if (clicked < 1 || clicked > source.count) return;
  let first = clicked,
    last = clicked;
  if (selection) {
    const end =
      selection.endLineNumber -
      Number(
        selection.endColumn === 1 &&
          selection.endLineNumber > selection.startLineNumber,
      );
    if (clicked >= selection.startLineNumber && clicked <= end) {
      first = selection.startLineNumber;
      last = Math.min(end, source.count);
    }
  }
  return {
    side,
    start: source.start + first - 1,
    end: source.start + last - 1,
  };
}
