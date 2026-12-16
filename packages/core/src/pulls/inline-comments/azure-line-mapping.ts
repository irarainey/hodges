import { diffArrays } from "diff";
import { azureItemText } from "../../diff/file-contents";
import { recordHandledException } from "../../observability/host-diagnostics";
import { RepositoryError } from "../../repository/errors";
import { isChangedFilePath } from "../changed-file-path";
import { isRecord, type PullContext } from "../context";
import { positive } from "./posted";

type Edit = { before: string; after: string; trackingId?: number };
type Range = { start: number; end: number; shift: number; revised?: true };

function pathKey(path: string) {
  return path.replace(/^\//, "");
}

// Azure represents edit (2) and rename (8) as either flags or a comma-separated list.
function editKind(value: unknown) {
  if (value === 2 || value === 8 || value === 10) return value;
  if (typeof value !== "string") return;
  let kind = 0;
  for (const flag of value.toLowerCase().split(",")) {
    if (flag.trim() === "edit") kind |= 2;
    else if (flag.trim() === "rename") kind |= 8;
    else return;
  }
  return kind;
}

export function iterationChanges(entries: unknown[]) {
  const changed = new Set<number | string>();
  const edits = new Map<string, Edit>();
  for (const change of entries) {
    if (
      !isRecord(change) ||
      !isRecord(change.item) ||
      !isChangedFilePath(change.item.path)
    )
      return;
    const after = change.item.path;
    const original = change.originalPath;
    if (original != null && original !== "" && !isChangedFilePath(original))
      return;
    const before = isChangedFilePath(original) ? original : after;
    const trackingId = positive(change.changeTrackingId)
      ? change.changeTrackingId
      : undefined;
    const kind = editKind(change.changeType);
    const edit =
      kind &&
      !change.item.isFolder &&
      change.item.gitObjectType !== "commit" &&
      (!(kind & 8) || isChangedFilePath(original)) &&
      (kind & 8 || pathKey(before) === pathKey(after))
        ? { before, after, trackingId }
        : undefined;
    // A reused path isn't enough to choose between two changes.
    for (const key of new Set([pathKey(before), pathKey(after)])) {
      if (edit && !changed.has(key)) edits.set(key, edit);
      else edits.delete(key);
      changed.add(key);
    }
    if (trackingId) changed.add(trackingId);
  }
  return (path: string, trackingId?: number) => {
    const key = pathKey(path);
    const edit = edits.get(key);
    if (edit && (!trackingId || edit.trackingId === trackingId)) return edit;
    return changed.has(key) || (trackingId && changed.has(trackingId))
      ? "unknown"
      : "unchanged";
  };
}

function mappedLine(ranges: Range[], line: number) {
  const range = ranges.find(({ start, end }) => start <= line && line < end);
  return range && { line: line + range.shift, revised: range.revised };
}

// Only compare paths Azure listed as edits between the two pinned source
// commits. Keep the small-file limit and share each comparison across replies.
export function azureLineMapping(
  ctx: PullContext,
  signal: AbortSignal,
  head: string,
) {
  const cache = new Map<string, Range[]>();
  let remaining = 4;
  return async (before: string, edit: Edit, line: number) => {
    signal.throwIfAborted();
    const key = JSON.stringify([before, edit.before, edit.after]);
    const hit = cache.get(key);
    if (hit) return mappedLine(hit, line);
    if (!remaining) return;
    remaining--;
    const ranges: Range[] = [];
    cache.set(key, ranges);
    try {
      const [original, current] = await Promise.all([
        azureItemText(ctx, edit.before, before),
        azureItemText(ctx, edit.after, head),
      ]);
      signal.throwIfAborted();
      if (typeof original !== "string" || typeof current !== "string") return;
      const changes = diffArrays(
        original.split(/\r?\n/),
        current.split(/\r?\n/),
        { timeout: 100 },
      );
      if (!changes) return;
      let oldLine = 1,
        newLine = 1;
      for (const [index, change] of changes.entries()) {
        if (!change.added && !change.removed) {
          const end = oldLine + change.count;
          const shift = newLine - oldLine;
          ranges.push({ start: oldLine, end, shift });
        } else if (change.removed && change.count === 1) {
          // Azure anchors a replaced line at the start of its replacement,
          // even when the fix expands it into several lines.
          const added = changes[index + 1];
          const previous = changes[index - 1];
          const next = changes[index + 2];
          if (
            added?.added &&
            added.value[0]?.trim() &&
            previous &&
            !previous.added &&
            !previous.removed &&
            next &&
            !next.added &&
            !next.removed &&
            previous.value.at(-1)?.trim() &&
            next.value[0]?.trim()
          )
            ranges.push({
              start: oldLine,
              end: oldLine + 1,
              shift: newLine - oldLine,
              revised: true,
            });
        }
        if (!change.added) oldLine += change.count;
        if (!change.removed) newLine += change.count;
      }
      return mappedLine(ranges, line);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof RepositoryError)) throw error;
      recordHandledException("pull-metadata", error);
    }
  };
}
