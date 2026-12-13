import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type { FileSummary } from "../pulls/context";
import { type StreamedText, streamedPatch } from "./streamed-patch";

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
    if (before === after)
      return { reason: "There are no changed lines of text." };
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
  return result.patch
    ? result
    : { reason: result.reason ?? "There are no changed lines of text." };
}
