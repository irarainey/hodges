import type {
  ChatDelta,
  ReviewChatResult,
  ReviewProgress,
  ReviewResult,
} from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { webActivity } from "../app/interface-errors";
import { httpFailure, streamHttpFailure } from "./http-error";
import {
  isReviewProgress,
  isReviewResult,
  type ReviewScope,
} from "./review-payload";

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

function isChatReply(value: unknown, id: string): value is ReviewChatResult {
  if (!value || typeof value !== "object" || !("thread" in value)) return false;
  const thread = value.thread;
  return (
    !!thread &&
    typeof thread === "object" &&
    "id" in thread &&
    thread.id === id &&
    "label" in thread &&
    typeof thread.label === "string" &&
    "updatedAt" in thread &&
    typeof thread.updatedAt === "number" &&
    (!("head" in thread) || typeof thread.head === "string") &&
    (!("lineRevision" in thread) || typeof thread.lineRevision === "string") &&
    (!("filePath" in thread) || typeof thread.filePath === "string") &&
    "reviewSummary" in thread &&
    typeof thread.reviewSummary === "string" &&
    "turns" in thread &&
    Array.isArray(thread.turns) &&
    thread.turns.every(
      (turn) =>
        turn &&
        typeof turn.question === "string" &&
        typeof turn.answer === "string",
    )
  );
}

export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  id: string,
  onText: (delta: ChatDelta) => void,
  failure = httpFailure,
): Promise<ReviewChatResult> {
  let result: ReviewChatResult | undefined;
  await readEvents(
    body,
    (event, data) => {
      if (!data.length) return "continue";
      const value: unknown = JSON.parse(data.join("\n"));
      if (event === "error") {
        const cause = streamHttpFailure(value, failure);
        if (cause) throw cause;
      }
      if (event === "error" && typeof value === "string")
        throw new Error(value);
      if (event === "retry" && value === null) {
        onText(null);
        return "continue";
      }
      if (event === "text" && typeof value === "string") {
        onText(value);
        return "continue";
      }
      if (event === "done" && isChatReply(value, id)) {
        result = value;
        return "done";
      }
      throw new Error("Invalid chat reply event.");
    },
    "Chat reply",
  );
  if (!result) throw new Error("Missing chat reply.");
  return result;
}

export async function readReviewStream(
  body: ReadableStream<Uint8Array>,
  scope: ReviewScope,
  onProgress: (event: ReviewProgress) => void,
  failure = httpFailure,
): Promise<ReviewResult> {
  let result: ReviewResult | undefined;
  await readEvents(
    body,
    (event, data) => {
      if (!data.length) return "continue";
      const value: unknown = JSON.parse(data.join("\n"));
      if (event === "error") {
        const cause = streamHttpFailure(value, failure);
        if (cause) throw cause;
      }
      if (
        event === "error" &&
        value &&
        typeof value === "object" &&
        "staleFileDiff" in value &&
        value.staleFileDiff === true &&
        "error" in value &&
        typeof value.error === "string"
      )
        throw new StaleFileDiffError(value.error);
      if (event === "error" && typeof value === "string")
        throw new Error(value);
      if (event === "progress" && isReviewProgress(value)) {
        onProgress(value);
        return "continue";
      }
      if (event === "done" && isReviewResult(value, scope)) {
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

export async function readEvents(
  body: ReadableStream<Uint8Array>,
  receive: (event: string, data: string[]) => Outcome,
  label: string,
  waitForEnd = false,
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
          if (receive(event, data) === "done") {
            // Finite repository reads close after the result. Cancelling here
            // can tell the host we disconnected while it was writing "done".
            if (waitForEnd) {
              while (!(await reader.read()).done) {
                // Drain the response to its natural end.
              }
            }
            return;
          }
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
    await reader
      .cancel()
      .catch((cause: unknown) =>
        webActivity("closeStream")("failed", undefined, cause),
      );
    reader.releaseLock();
  }
}
