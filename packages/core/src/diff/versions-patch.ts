import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type { FileSummary } from "../pulls/context";
import { renamed } from "./preview";
import { type StreamedText, streamedPatch } from "./streamed-patch";

// Call only after comparing the pinned versions, never for an omitted diff.
export function renamePatch(
  file: FileSummary & { previousPath: string },
  modeChange?: unknown,
) {
  const path = (name: string) =>
    /[\r\n]/.test(name) ? JSON.stringify(name) : name;
  return [
    ...(typeof modeChange === "string" ? [modeChange] : []),
    "similarity index 100%",
    `rename from ${path(file.previousPath)}`,
    `rename to ${path(file.path)}`,
  ].join("\n");
}

function unchanged(file: FileSummary, identity?: string) {
  return renamed(file)
    ? { patch: renamePatch(file), identity }
    : { reason: "There are no changed lines of text." };
}

export async function versionsPatch(
  file: FileSummary,
  before: string | StreamedText,
  after: string | StreamedText,
  signal: AbortSignal,
): Promise<
  | { patch: string; identity?: string; reason?: never }
  | { reason: string; patch?: never; identity?: never }
> {
  signal.throwIfAborted();
  if (typeof before === "string" && typeof after === "string") {
    if (before === after) return unchanged(file);
    let lines = 0;
    for (const text of [before, after]) {
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 10 && ++lines > 160_000) break;
      }
    }
    if (lines <= 160_000) {
      const patch = createTwoFilesPatch(
        file.previousPath ?? file.path,
        file.path,
        before,
        after,
        undefined,
        undefined,
        { context: 3, timeout: 150, headerOptions: OMIT_HEADERS },
      );
      if (patch) return { patch };
    }
  }
  const result = await streamedPatch(before, after, signal);
  if (result.reason !== undefined || result.patch) return result;
  return unchanged(file, result.identity);
}
