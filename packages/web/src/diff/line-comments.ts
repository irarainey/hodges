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
  for (const side of ["after", "before"] as const) {
    const start = a[side],
      end = b[side];
    if (
      start !== undefined &&
      end !== undefined &&
      end - start === last - first
    )
      return { side, start, end };
  }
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
