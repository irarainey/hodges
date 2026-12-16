import type { FileComment } from "../../contracts/inline-comments";
import { boundedBody } from "../../diff/file-contents";
import { recordHandledException } from "../../observability/host-diagnostics";
import { RepositoryError } from "../../repository/errors";
import { isRecord, type PullContext } from "../context";

const invalid = () =>
  new RepositoryError("GitHub didn't return review thread status.");

async function threadPage(response: Response) {
  const body = await boundedBody(response);
  if (!body) throw invalid();
  let result: unknown;
  try {
    result = JSON.parse(body.toString("utf8"));
  } catch {
    throw invalid();
  }
  if (!isRecord(result) || result.errors || !isRecord(result.data))
    throw invalid();
  const repository = result.data.repository;
  const pull = isRecord(repository) && repository.pullRequest;
  const threads = isRecord(pull) && pull.reviewThreads;
  if (
    !isRecord(threads) ||
    !Array.isArray(threads.nodes) ||
    !isRecord(threads.pageInfo)
  )
    throw invalid();
  return { nodes: threads.nodes, page: threads.pageInfo };
}

export async function githubThreadStatus(
  { reviewThreads }: PullContext,
  comments: Map<string, FileComment>,
  signal: AbortSignal,
) {
  if (!reviewThreads || !comments.size) return;
  const remaining = new Map<string, FileComment[]>();
  for (const comment of comments.values()) {
    const root = comment.parentId ?? comment.id;
    const group = remaining.get(root) ?? [];
    group.push(comment);
    remaining.set(root, group);
  }
  const seen = new Set<string>();
  let after: string | undefined;
  try {
    for (let page = 0; page < 10 && remaining.size; page++) {
      signal.throwIfAborted();
      const { nodes, page: info } = await threadPage(
        await reviewThreads(after),
      );
      for (const thread of nodes) {
        if (
          !isRecord(thread) ||
          typeof thread.isResolved !== "boolean" ||
          !isRecord(thread.comments) ||
          !Array.isArray(thread.comments.nodes)
        )
          continue;
        const [root] = thread.comments.nodes;
        if (!isRecord(root)) continue;
        const id = root.fullDatabaseId;
        if (typeof id !== "string" && typeof id !== "number") continue;
        const group = remaining.get(String(id));
        if (!group) continue;
        for (const comment of group)
          comment.status = thread.isResolved ? "resolved" : "open";
        remaining.delete(String(id));
      }
      if (info.hasNextPage === false) return;
      if (
        info.hasNextPage !== true ||
        typeof info.endCursor !== "string" ||
        !info.endCursor ||
        info.endCursor.length > 1024 ||
        seen.has(info.endCursor)
      )
        throw invalid();
      after = info.endCursor;
      seen.add(after);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    // Missing status must not hide comments already read via REST.
    recordHandledException("pull-metadata", error);
  }
}
