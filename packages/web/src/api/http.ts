import type {
  ApiClient,
  ChatDelta,
  PullOpenUpdate,
  ReviewChatRequest,
  ReviewChatResult,
  ReviewedPullDetails,
  ReviewLength,
  ReviewModel,
  ReviewOptions,
  ReviewProgress,
  ReviewResult,
  ReviewSelection,
} from "@workspace/core/contracts";
import { checkCommitFiles } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type {
  PullPage,
  PullSummary,
  RepositoryInput,
} from "@workspace/core/repositories";
import type {
  PreferenceUpdate,
  WorkspacePreferences,
} from "@workspace/core/workspace-preferences";
import {
  checkBranchComparison,
  checkBranchPage,
  checkBranchReview,
} from "./branch-payload";
import { HttpAccountClient } from "./http-account";
import { HttpError } from "./http-error";
import { checkInlineComments, checkPullComments } from "./inline-comments";
import {
  checkPullDetails,
  checkPullFeedback,
  checkPullOpenPreview,
  checkPullPage,
} from "./pull-payload";
import { readRepositoryStream } from "./repository-stream";
import { isReviewResult, reviewScope } from "./review-payload";
import { readChatStream, readReviewStream } from "./stream";

export { HttpError } from "./http-error";

export class HttpApiClient extends HttpAccountClient implements ApiClient {
  async getPreferences(): Promise<WorkspacePreferences | null> {
    return (await this.request("preferences", { cache: "no-store" })).json();
  }
  async updatePreferences(
    input: PreferenceUpdate,
  ): Promise<WorkspacePreferences> {
    return (
      await this.request("preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        keepalive: !("import" in input),
      })
    ).json();
  }
  async connectRepository(input: RepositoryInput): Promise<string> {
    const repository: string = await (
      await this.request("repositories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      })
    ).json();
    this.descriptionImages.clear(repository);
    return repository;
  }
  async removeRepository(url: string): Promise<void> {
    await this.request(`repositories?${new URLSearchParams({ url })}`, {
      method: "DELETE",
    });
    this.descriptionImages.clear(url);
  }
  async clearReviewData(): Promise<void> {
    await this.request("repositories/cache", { method: "DELETE" });
    this.descriptionImages.clear();
  }
  private async branchResult(
    path: string,
    params: Record<string, string>,
    signal: AbortSignal,
    method: "GET" | "POST",
  ) {
    signal.throwIfAborted();
    try {
      const response = await this.request(
        `repositories/branches${path}?${new URLSearchParams(params)}`,
        { method, signal, cache: "no-store" },
      );
      return await response.json();
    } finally {
      signal.throwIfAborted();
    }
  }
  async listBranches(url: string, page: number, signal: AbortSignal) {
    return checkBranchPage(
      await this.branchResult("", { url, page: String(page) }, signal, "GET"),
    );
  }
  async getBranchComparison(url: string, branch: string, signal: AbortSignal) {
    return checkBranchComparison(
      await this.branchResult("/comparison", { url, branch }, signal, "GET"),
      branch,
    );
  }
  async reviewBranch(
    url: string,
    branch: string,
    revision: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ) {
    const result = await this.branchResult(
      "/review",
      {
        url,
        branch,
        revision,
        ...(model !== undefined && { model }),
        ...(length !== undefined && { length }),
      },
      signal,
      "POST",
    );
    return checkBranchReview(result, revision);
  }
  private async previewRead<T, P>(
    query: URLSearchParams,
    signal: AbortSignal | undefined,
    checkResult: (result: T) => T,
    checkPreview: (value: P) => P,
    onPreview?: (preview: P) => void,
  ) {
    const response = await this.request(`repositories?${query}`, {
      cache: "no-store",
      signal,
      ...(onPreview && { headers: { Accept: "text/event-stream" } }),
    });
    if (onPreview)
      return readRepositoryStream(
        response,
        checkResult,
        checkPreview,
        onPreview,
        this.failure,
        signal,
      );
    const result: T = await response.json();
    signal?.throwIfAborted();
    return checkResult(result);
  }

  listPullRequests(
    url: string,
    page: number,
    model?: string,
    length?: ReviewLength,
    signal?: AbortSignal,
    onPreview?: (page: PullPage) => void,
  ): Promise<PullPage> {
    return this.previewRead(
      new URLSearchParams({
        url,
        page: String(page),
        ...(model && { model }),
        ...(length && { length }),
      }),
      signal,
      checkPullPage,
      checkPullPage,
      onPreview,
    );
  }

  getPullDetails(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
    signal?: AbortSignal,
    onPreview?: (preview: PullOpenUpdate) => void,
  ): Promise<ReviewedPullDetails> {
    return this.previewRead(
      new URLSearchParams({
        url,
        pull: String(number),
        ...(model && { model }),
        ...(length && { length }),
      }),
      signal,
      checkPullDetails,
      checkPullOpenPreview,
      onPreview,
    );
  }

  async getOpenPull(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullSummary | null> {
    return (
      await this.request(
        `repositories?${new URLSearchParams({ url, pull: String(number), view: "status", ...(model && { model }), ...(length && { length }) })}`,
        { cache: "no-store" },
      )
    )
      .json()
      .then(checkPullFeedback);
  }

  async listReviewModels(): Promise<ReviewModel[]> {
    return (await this.request("review-models", { cache: "no-store" })).json();
  }
  async reviewChat(
    url: string,
    number: number,
    request: ReviewChatRequest,
    onText?: (delta: ChatDelta) => void,
  ): Promise<ReviewChatResult> {
    const stream = request.action === "ask" && onText;
    const response = await this.request(
      `repositories/chat?${new URLSearchParams({ url, pull: String(number) })}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(stream && { Accept: "text/event-stream" }),
        },
        body: JSON.stringify(request),
      },
    );
    if (!stream || request.action !== "ask") return response.json();
    if (
      !response.body ||
      !response.headers.get("Content-Type")?.includes("text/event-stream")
    )
      throw new Error("Chat reply stream missing.");
    return readChatStream(response.body, request.id, stream);
  }
  async setReviewConcurrency(value: number) {
    await this.request(`review-concurrency?limit=${value}`, { method: "PUT" });
  }

  async getFileChange(
    url: string,
    number: number,
    path: string,
    signal: AbortSignal,
  ): Promise<FileChange> {
    return (
      await this.request(
        `repositories?${new URLSearchParams({ url, pull: String(number), file: path })}`,
        { cache: "no-store", signal },
      )
    ).json();
  }
  getDescriptionImage(
    url: string,
    number: number,
    key: string,
    signal: AbortSignal,
    fresh?: boolean,
    onCached?: (preview: string) => void,
  ) {
    return this.descriptionImages.read(
      url,
      number,
      key,
      signal,
      fresh,
      onCached,
    );
  }
  async getInlineComments(
    url: string,
    number: number,
    revision: string,
    signal: AbortSignal,
  ) {
    const response = await this.request(
      `repositories?${new URLSearchParams({ url, pull: String(number), view: "inline-comments", revision })}`,
      { cache: "no-store", signal },
    );
    const comments: unknown = await response.json();
    signal.throwIfAborted();
    return checkInlineComments(comments);
  }
  async getCommitFiles(
    url: string,
    number: number,
    commit: string,
    signal: AbortSignal,
  ) {
    const response = await this.request(
      `repositories?${new URLSearchParams({ url, pull: String(number), view: "commit-files", commit })}`,
      { cache: "no-store", signal },
    );
    const files: unknown = await response.json();
    signal.throwIfAborted();
    return checkCommitFiles(files);
  }
  async getPullComments(url: string, number: number, signal: AbortSignal) {
    const response = await this.request(
      `repositories?${new URLSearchParams({ url, pull: String(number), view: "pull-comments" })}`,
      { cache: "no-store", signal },
    );
    const comments: unknown = await response.json();
    signal.throwIfAborted();
    return checkPullComments(comments);
  }
  async summarisePull(
    url: string,
    number: number,
    signal: AbortSignal,
    selection?: ReviewSelection,
    model?: string,
    length?: ReviewLength,
    options?: ReviewOptions,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<ReviewResult> {
    const file = selection && !("commit" in selection) ? selection : undefined;
    const scope = reviewScope(selection);
    const path = `repositories/summary?${new URLSearchParams({ url, pull: String(number), ...(model && { model }), ...(length && { length }), ...(options?.concurrency !== undefined && { concurrency: String(options.concurrency) }), ...(options?.snapshot && { snapshot: options.snapshot }), ...(options?.fresh && { fresh: "true" }), ...(options?.overviewOnly && { overviewOnly: "true" }), ...(options?.resumeDescription !== undefined && { resumeDescription: options.resumeDescription }), ...(file && { file: file.path, fingerprint: file.fingerprint }), ...(selection && "commit" in selection && { commit: selection.commit }) })}`;
    // Fetch can abort before the host finishes releasing the previous model.
    // Only retry 409: the host declined the request before starting a model call.
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const response = await this.request(path, {
          method: "POST",
          signal,
          ...(onProgress && { headers: { Accept: "text/event-stream" } }),
        });
        if (!onProgress) {
          const result: unknown = await response.json();
          if (!isReviewResult(result, scope))
            throw new Error("Invalid review result.");
          return result;
        }
        if (
          !response.body ||
          !response.headers.get("Content-Type")?.includes("text/event-stream")
        )
          throw new Error("Review progress stream missing.");
        return await readReviewStream(response.body, scope, (event) => {
          if (!signal.aborted) onProgress(event);
        });
      } catch (error) {
        if (
          !(error instanceof HttpError) ||
          error.status !== 409 ||
          attempt >= 4
        )
          throw error;
        await new Promise<void>((resolve) =>
          setTimeout(resolve, 250 * 2 ** attempt),
        );
      }
    }
  }
}
