import type { Context } from "hono";
import { parseAccept } from "hono/utils/accept";

const minBytes = 1024;
const maxBytes = 8 * 1024 * 1024;

// Opt in only for completed data responses, never credentials or event streams.
export function compressibleJson(c: Context, value: unknown): Response {
  const json = JSON.stringify(value);
  const response = c.body(json, undefined, {
    "Content-Type": "application/json",
  });
  const { headers } = response;
  if (
    json === undefined ||
    response.status !== 200 ||
    headers.has("Content-Encoding") ||
    headers.has("Content-Range") ||
    headers.has("Set-Cookie") ||
    /(?:^|,)\s*no-transform\s*(?:,|$)/i.test(headers.get("Cache-Control") ?? "")
  )
    return response;

  const vary = headers
    .get("Vary")
    ?.toLowerCase()
    .split(",")
    .map((v) => v.trim());
  if (!vary?.includes("*") && !vary?.includes("accept-encoding"))
    headers.append("Vary", "Accept-Encoding");
  const accepted = parseAccept(c.req.header("Accept-Encoding") ?? "");
  const weight = (coding: string) =>
    accepted.find(({ type }) => type.toLowerCase() === coding)?.q;
  const wildcard = weight("*");
  const gzip = weight("gzip") ?? wildcard ?? 0;
  const identity = weight("identity") ?? wildcard;
  if (gzip > 0 && gzip >= (identity ?? 0)) {
    const bytes = Buffer.byteLength(json);
    if (bytes <= maxBytes && (bytes >= minBytes || identity === 0)) {
      headers.set("Content-Encoding", "gzip");
      headers.delete("Content-Length");
      const etag = headers.get("ETag");
      if (etag && !etag.startsWith("W/")) headers.set("ETag", `W/${etag}`);
      return new Response(
        c.req.method === "HEAD"
          ? null
          : response.body?.pipeThrough(new CompressionStream("gzip")),
        response,
      );
    }
  }
  if (identity !== 0) return response;
  headers.delete("Content-Length");
  headers.delete("ETag");
  return new Response(null, { status: 406, headers });
}

export function isJsonRequest(c: Context) {
  return c.req.header("Content-Type")?.split(";")[0] === "application/json";
}
