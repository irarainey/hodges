import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import { recordHandledException } from "../observability/host-diagnostics";
import { RepositoryError } from "../repository/errors";

export interface StreamedText {
  open(): Promise<Response>;
  blob?: string;
}

class CompareLimit extends Error {}
const maxPatchBytes = 16 * 1024 * 1024;
const maxLine = maxPatchBytes / 2;

async function* bytes(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader)
    throw new RepositoryError("The provider returned an empty file response.");
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

async function* lines(
  source: StreamedText | string,
  signal: AbortSignal,
  identity: ReturnType<typeof createHash>,
) {
  const response =
    typeof source === "string" ? new Response(source) : await source.open();
  let blob: ReturnType<typeof createHash> | undefined;
  const sha = typeof source !== "string" && source.blob;
  let input = response;
  if (sha && typeof source !== "string") {
    let length = 0;
    for await (const part of bytes(response, signal)) length += part.byteLength;
    blob = createHash("sha1").update(`blob ${length}\0`);
    input = await source.open();
  }
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let carry = "";
  for await (const part of bytes(input, signal)) {
    blob?.update(part);
    identity.update(part);
    let text: string;
    try {
      text = decoder.decode(part, { stream: true });
    } catch {
      throw new CompareLimit("The file is not UTF-8 text.");
    }
    if (text.includes("\0"))
      throw new CompareLimit("Binary file; no text diff is available.");
    let start = 0;
    for (
      let end = text.indexOf("\n");
      end >= 0;
      end = text.indexOf("\n", start)
    ) {
      if (carry.length + end - start > maxLine)
        throw new CompareLimit(
          "A single line exceeds the streaming comparison limit.",
        );
      yield carry + text.slice(start, end + 1);
      carry = "";
      start = end + 1;
    }
    carry += text.slice(start);
    if (carry.length > maxLine)
      throw new CompareLimit(
        "A single line exceeds the streaming comparison limit.",
      );
  }
  try {
    carry += decoder.decode();
  } catch {
    throw new CompareLimit("The file is not UTF-8 text.");
  }
  if (blob && blob.digest("hex") !== sha)
    throw new RepositoryError(
      "GitHub returned content that does not match the listed blob.",
    );
  if (carry) yield carry;
}

// Keep a window from each pinned version, synchronizing on equal lines near
// the window boundary so an insertion does not shift every subsequent block.
export async function streamedPatch(
  before: StreamedText | string,
  after: StreamedText | string,
  signal: AbortSignal,
) {
  function side(source: StreamedText | string) {
    const hash = createHash("sha256");
    const iterator = lines(source, signal, hash);
    const buffer: string[] = [];
    let done = false;
    return {
      hash,
      iterator,
      buffer,
      offset: 0,
      async fill() {
        let size = buffer.reduce((sum, line) => sum + line.length, 0);
        while (!done && buffer.length < 768 && size < 128_000) {
          const next = await iterator.next();
          if (next.done) done = true;
          else {
            buffer.push(next.value);
            size += next.value.length;
          }
        }
      },
    };
  }
  const a = side(before),
    b = side(after),
    patches: string[] = [];
  let stored = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      await a.fill();
      await b.fill();
      if (!a.buffer.length && !b.buffer.length) break;
      let n = a.buffer.length,
        m = b.buffer.length;
      if (n && m && a.buffer[n - 1] !== b.buffer[m - 1]) {
        const ends = new Map(b.buffer.map((line, i) => [line, i + 1]));
        for (let i = n - 1; i >= 0; i--) {
          const j = ends.get(a.buffer[i]);
          if (j !== undefined) {
            n = i + 1;
            m = j;
            break;
          }
        }
      }
      const old = a.buffer.splice(0, n).join(""),
        updated = b.buffer.splice(0, m).join("");
      if (old !== updated) {
        const patch = createTwoFilesPatch(
          "",
          "",
          old,
          updated,
          undefined,
          undefined,
          { headerOptions: OMIT_HEADERS, timeout: 150, context: 3 },
        );
        if (!patch)
          throw new CompareLimit(
            "The text comparison exceeded its time limit.",
          );
        const shifted = patch.replace(
          /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/gm,
          (
            _,
            x: string,
            xc: string | undefined,
            y: string,
            yc: string | undefined,
          ) =>
            `@@ -${Number(x) + a.offset}${xc ?? ""} +${Number(y) + b.offset}${yc ?? ""} @@`,
        );
        stored += Buffer.byteLength(shifted);
        if (stored > maxPatchBytes)
          throw new CompareLimit(
            "The complete diff exceeds the 16 MiB streaming comparison budget. No file rating was assigned.",
          );
        patches.push(shifted);
      }
      a.offset += n;
      b.offset += m;
    }
    return {
      patch: patches.join(""),
      identity: `${a.hash.digest("hex")}:${b.hash.digest("hex")}`,
    };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof CompareLimit) {
      recordHandledException("file-diff", error);
      return { reason: error.message };
    }
    throw error;
  } finally {
    await Promise.all([
      a.iterator.return(undefined),
      b.iterator.return(undefined),
    ]);
  }
}
