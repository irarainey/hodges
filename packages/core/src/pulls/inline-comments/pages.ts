import {
  maxInlineComments,
  type PullComment,
} from "../../contracts/inline-comments";
import { boundedBody } from "../../diff/file-contents";
import { RepositoryError } from "../../repository/errors";
import { isRecord, type PullContext } from "../context";
import { hasNextPage } from "../pagination";

export function commentPages<T extends PullComment>(
  ctx: PullContext,
  signal: AbortSignal,
) {
  const result = new Map<string, T>();
  const azure = !ctx.github && !ctx.gitlab;
  const oversized = () =>
    new RepositoryError(
      "There are too many comments to display here. Open the PR on the provider website.",
    );
  const invalid = () =>
    new RepositoryError("The provider returned unexpected comment data.");
  let remainingBytes = 16 * 1024 * 1024;
  async function collect(url: URL, project: (rows: unknown[]) => Iterable<T>) {
    const seenTokens = new Set<string>();
    if (!azure) url.searchParams.set("per_page", "100");
    for (let page = 1; page <= 30; page++) {
      signal.throwIfAborted();
      if (!azure) url.searchParams.set("page", String(page));
      const response = await ctx.request(url);
      const body = await boundedBody(response, remainingBytes);
      signal.throwIfAborted();
      if (!body) throw oversized();
      remainingBytes -= body.byteLength;
      let data: unknown;
      try {
        data = JSON.parse(body.toString("utf8"));
      } catch {
        throw invalid();
      }
      const rows = azure && isRecord(data) ? data.value : data;
      if (!Array.isArray(rows) || (!azure && rows.length > 100))
        throw invalid();
      for (const comment of project(rows)) {
        result.set(comment.id, comment);
        if (result.size > maxInlineComments) throw oversized();
      }
      if (azure) {
        const next = response.headers.get("x-ms-continuationtoken");
        if (!next) return;
        if (next.length > 1024 || seenTokens.has(next)) throw invalid();
        seenTokens.add(next);
        url.searchParams.set("continuationToken", next);
      } else if (!hasNextPage(response.headers, ctx.gitlab)) return;
    }
    throw oversized();
  }
  return { collect, result };
}
