import type { LineChatSelection } from "../contracts/chat";
import { sourceDiffLines } from "../diff/lines";
import type { FilePatch } from "../diff/patch";
import { RepositoryError } from "../repository/errors";
import { excludedFileCategory } from "../review/reports/risk";

export function isLineSelection(value: unknown): value is LineChatSelection {
  if (!value || typeof value !== "object") return false;
  const { path, fingerprint, revision, side, start, end } =
    value as Partial<LineChatSelection>;
  return (
    typeof path === "string" &&
    !!path &&
    path.length <= 4096 &&
    !path.includes("\0") &&
    !excludedFileCategory(path) &&
    typeof fingerprint === "string" &&
    /^[a-f0-9]{64}$/.test(fingerprint) &&
    typeof revision === "string" &&
    !!revision &&
    revision.length <= 512 &&
    (side === "unified" || side === "before" || side === "after") &&
    typeof start === "number" &&
    Number.isSafeInteger(start) &&
    start >= 1 &&
    typeof end === "number" &&
    Number.isSafeInteger(end) &&
    end >= start
  );
}

export function lineEvidence(
  file: FilePatch,
  { side, start, end }: LineChatSelection,
) {
  const lines = file.patch.split("\n");
  const coords = [...sourceDiffLines(file.patch)].map(([row, coord]) => ({
    row,
    ...coord,
  }));
  const at = (coord: (typeof coords)[number]) =>
    side === "unified" ? coord.row : coord[side];
  const first = coords.findIndex((coord) => at(coord) === start);
  const last = coords.findIndex((coord) => at(coord) === end);
  if (first < 0 || last < first || coords[first].hunk !== coords[last].hunk)
    throw new RepositoryError(
      "Select lines within a single visible change block.",
    );
  const isSelected = (coord: (typeof coords)[number]) => {
    const line = at(coord);
    return line !== undefined && line >= start && line <= end;
  };
  const selected = coords.slice(first, last + 1).filter(isSelected);
  const label = (source: "before" | "after") => {
    const numbers = selected.flatMap((coord) => coord[source] ?? []);
    if (!numbers.length) return;
    return `${source === "before" ? "Before" : "After"} ${numbers[0]}${numbers.length === 1 ? "" : `–${numbers.at(-1)}`}`;
  };
  const range = (
    side === "unified" ? [label("before"), label("after")] : [label(side)]
  )
    .filter(Boolean)
    .join(" / ");
  const beforeOnly =
    side === "before" || selected.every((row) => row.after === undefined);
  return {
    label: `${beforeOnly ? (file.previousPath ?? file.path) : file.path} · ${range}`,
    evidence: {
      path: file.path,
      previousPath: file.previousPath,
      side,
      lines: coords
        .slice(Math.max(0, first - 3), last + 4)
        .filter((coord) => coord.hunk === coords[first].hunk)
        .map((coord) => ({
          before: coord.before,
          after: coord.after,
          diff: lines[coord.row],
          selected: isSelected(coord),
        })),
    },
  };
}
