import type {
  ApiClient,
  BranchReview,
  PullDraft,
  ReviewLength,
  ReviewProgress,
} from "@workspace/core/contracts";
import {
  checkBranchComparison,
  checkBranchFileReview,
  checkBranchHead,
  checkBranchPage,
  checkBranchProgress,
  checkBranchReview,
  checkBranchTarget,
  checkPullDraft,
} from "./branch-payload";
import { readRepositoryStream } from "./repository-stream";

type BranchApi = Pick<
  ApiClient,
  | "listBranches"
  | "getBranchHead"
  | "getBranchTarget"
  | "getBranchComparison"
  | "generatePullDraft"
  | "reviewBranch"
  | "reviewBranchFile"
>;

export function httpBranches(
  request: (path: string, init: RequestInit) => Promise<Response>,
  failure: (status: number, detail: unknown) => Error,
): BranchApi {
  const profile = (model?: string, length?: ReviewLength) => ({
    ...(model !== undefined && { model }),
    ...(length !== undefined && { length }),
  });
  async function response<T>(
    path: string,
    params: Record<string, string>,
    signal: AbortSignal,
    method: "GET" | "POST",
    check: (value: T) => T,
    progress?: (event: ReviewProgress) => void,
  ) {
    signal.throwIfAborted();
    try {
      const reply = await request(
        `repositories/branches${path}?${new URLSearchParams(params)}`,
        {
          method,
          signal,
          cache: "no-store",
          ...(progress && { headers: { Accept: "text/event-stream" } }),
        },
      );
      if (progress)
        return await readRepositoryStream(
          reply,
          check,
          (event: ReviewProgress) =>
            checkBranchProgress(event, params.revision, params.url),
          progress,
          failure,
          signal,
          "progress",
        );
      return check(await reply.json());
    } finally {
      signal.throwIfAborted();
    }
  }
  return {
    listBranches: (url, page, signal) =>
      response(
        "",
        typeof page === "string"
          ? { url, cursor: page }
          : { url, page: String(page) },
        signal,
        "GET",
        checkBranchPage,
      ),
    getBranchTarget: (url, signal) =>
      response("/target", { url }, signal, "GET", (value) =>
        checkBranchTarget(value, url),
      ),
    getBranchHead: (url, branch, signal) =>
      response("/head", { url, branch }, signal, "GET", (value) =>
        checkBranchHead(value, url),
      ),
    getBranchComparison: (url, branch, signal, model, length) =>
      response(
        "/comparison",
        { url, branch, ...profile(model, length) },
        signal,
        "GET",
        (value) => checkBranchComparison(value, branch, url),
      ),
    generatePullDraft: (url, branch, revision, signal, model, length) =>
      response<PullDraft>(
        "/draft",
        { url, branch, revision, ...profile(model, length) },
        signal,
        "POST",
        checkPullDraft,
      ),
    reviewBranch: (
      url,
      branch,
      revision,
      signal,
      model,
      length,
      options,
      onProgress,
    ) =>
      response<BranchReview>(
        "/review",
        {
          url,
          branch,
          revision,
          ...profile(model, length),
          ...(options?.overviewOnly !== undefined && {
            overviewOnly: String(options.overviewOnly),
          }),
        },
        signal,
        "POST",
        (value) => checkBranchReview(value, revision, url),
        onProgress,
      ),
    reviewBranchFile: (
      url,
      branch,
      revision,
      path,
      signal,
      model,
      length,
      onProgress,
    ) =>
      response(
        "/review-file",
        { url, branch, revision, path, ...profile(model, length) },
        signal,
        "POST",
        (value) => checkBranchFileReview(value, path, url),
        onProgress,
      ),
  };
}
