import type {
  CachedFileReport,
  PullReport,
  ReviewProgress,
  ReviewResult,
} from "@workspace/core/contracts";
import { isRiskScores, overallRisk } from "@workspace/core/risk";

type Outcome = "continue" | "done";

function dispatch(
  event: string,
  data: string[],
  onText: (text: string) => void,
): Outcome {
  if (!data.length || !["text", "done", "error"].includes(event))
    return "continue";
  const payload: unknown = JSON.parse(data.join("\n"));
  if (event === "done" && payload === null) return "done";
  if (typeof payload !== "string" || event === "done") {
    throw new Error("Invalid connection event.");
  }
  if (event === "error") throw new Error(payload);
  onText(payload);
  return "continue";
}

export function readConnectionStream(
  body: ReadableStream<Uint8Array>,
  onText: (text: string) => void,
): Promise<void> {
  return readEvents(
    body,
    (event, data) => dispatch(event, data, onText),
    "Connection",
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}
function report(value: unknown): value is PullReport {
  return (
    record(value) &&
    typeof value.summary === "string" &&
    typeof value.rationale === "string" &&
    isRiskScores(value.scores) &&
    value.level === overallRisk(value.scores)
  );
}
function fileReport(value: unknown): value is CachedFileReport {
  return (
    record(value) &&
    typeof value.path === "string" &&
    typeof value.fingerprint === "string" &&
    report(value.report)
  );
}
export function isReviewResult(value: unknown): value is ReviewResult {
  return (
    record(value) &&
    report(value) &&
    (value.revision === undefined || typeof value.revision === "string") &&
    (value.fileReviews === undefined ||
      (Array.isArray(value.fileReviews) && value.fileReviews.every(fileReport)))
  );
}
function progress(value: unknown): value is ReviewProgress {
  return (
    record(value) &&
    (value.revision === undefined || typeof value.revision === "string") &&
    (value.kind === "synthesis" ||
      (value.kind === "files-listed" &&
        typeof value.total === "number" &&
        Number.isSafeInteger(value.total) &&
        value.total >= 0) ||
      (value.kind === "file-done" && fileReport(value.file)) ||
      (value.kind === "file-error" &&
        typeof value.path === "string" &&
        typeof value.message === "string") ||
      ((value.kind === "file-start" || value.kind === "file-unavailable") &&
        typeof value.path === "string"))
  );
}
export async function readReviewStream(
  body: ReadableStream<Uint8Array>,
  onProgress: (event: ReviewProgress) => void,
): Promise<ReviewResult> {
  let result: ReviewResult | undefined;
  await readEvents(
    body,
    (event, data) => {
      if (!data.length) return "continue";
      const value: unknown = JSON.parse(data.join("\n"));
      if (event === "error" && typeof value === "string")
        throw new Error(value);
      if (event === "progress" && progress(value)) {
        onProgress(value);
        return "continue";
      }
      if (event === "done" && isReviewResult(value)) {
        result = value;
        return "done";
      }
      throw new Error("Invalid review event.");
    },
    "Review",
  );
  if (!result) throw new Error("Missing review result.");
  return result;
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  receive: (event: string, data: string[]) => Outcome,
  label: string,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let skipLF = false;
  let event = "";
  let data: string[] = [];

  try {
    for (;;) {
      const chunk = await reader.read();
      const decoded = decoder.decode(chunk.value, { stream: !chunk.done });
      let offset = 0;
      for (let i = 0; i < decoded.length; i++) {
        const char = decoded[i];
        if (skipLF) {
          skipLF = false;
          if (char === "\n") {
            offset = i + 1;
            continue;
          }
        }
        if (char !== "\n" && char !== "\r") continue;
        const line = pending + decoded.slice(offset, i);
        pending = "";
        offset = i + 1;
        skipLF = char === "\r";
        if (!line) {
          if (receive(event, data) === "done") return;
          event = "";
          data = [];
          continue;
        }
        const split = line.indexOf(":");
        const field = split === -1 ? line : line.slice(0, split);
        const value =
          split === -1 ? "" : line.slice(split + 1).replace(/^ /, "");
        if (field === "event") event = value;
        if (field === "data") data.push(value);
      }
      pending += decoded.slice(offset);
      if (chunk.done)
        throw new Error(`${label} stream ended before completion.`);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
