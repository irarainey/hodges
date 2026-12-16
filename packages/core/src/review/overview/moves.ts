import { createHash } from "node:crypto";
import { removed, renamed } from "../../diff/preview";
import type { ChangeEvidence } from "./evidence";

export function pathChangeCounts(changes: ChangeEvidence[]) {
  let listedRenames = 0,
    unreviewedRenames = 0,
    matchingTextPairs = 0;
  for (const change of changes) {
    if (renamed(change)) {
      listedRenames++;
      if (!("review" in change)) unreviewedRenames++;
    }
    if (change.matchingTextPath && removed(change.status)) matchingTextPairs++;
  }
  if (listedRenames || matchingTextPairs)
    return { listedRenames, unreviewedRenames, matchingTextPairs };
}

// Only match complete, one-sided files. Preserve whitespace and the final
// newline marker; even an exact match says nothing about callers or intent.
function fileTextKey(patch: string, deletion: boolean) {
  const lines = patch.split("\n");
  const header = lines.shift();
  const count = header?.match(
    deletion ? /^@@ -1(?:,(\d+))? \+0,0 @@/ : /^@@ -0,0 \+1(?:,(\d+))? @@/,
  );
  if (!count) return;
  if (lines.at(-1) === "") lines.pop();
  const noNewline = lines.at(-1) === "\\ No newline at end of file";
  if (noNewline) lines.pop();
  const sign = deletion ? "-" : "+";
  if (
    !lines.length ||
    lines.length !== Number(count[1] ?? 1) ||
    !lines.every((line) => line.startsWith(sign))
  )
    return;
  const text = lines.map((line) => line.slice(1)).join("\n");
  if (!text.trim()) return;
  return createHash("sha256")
    .update(noNewline ? text : `${text}\n`, "utf16le")
    .digest("hex");
}

export function linkMatchingFiles(changes: ChangeEvidence[]) {
  const added = new Map<string, string | null>();
  const deleted = new Map<string, string | null>();
  for (const change of changes) {
    if (
      !("review" in change) ||
      change.partial ||
      change.fullChangedLines !== undefined ||
      change.previousPath
    )
      continue;
    const deletion = removed(change.status);
    if (!deletion && !/^add(?:ed)?$/i.test(change.status)) continue;
    const key = fileTextKey(change.patch, deletion);
    if (!key) continue;
    const side = deletion ? deleted : added;
    side.set(key, side.has(key) ? null : change.path);
  }
  const matches = new Map<string, string>();
  for (const [key, path] of added) {
    const before = deleted.get(key);
    if (!path || !before || path === before) continue;
    matches.set(path, before);
    matches.set(before, path);
  }
  if (!matches.size) return changes;
  return changes.map((change) => {
    const matchingTextPath = matches.get(change.path);
    return matchingTextPath ? { ...change, matchingTextPath } : change;
  });
}
