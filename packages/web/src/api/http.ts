import type {
  ApiClient,
  AuthStatus,
  ChatDelta,
  Credentials,
  GitHubChallenge,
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
import { checkDescriptionImage } from "@workspace/core/description-markdown";
import type { FileChange } from "@workspace/core/file-change";
import {
  PullDetailError,
  type PullPage,
  type PullSummary,
  RepositoryAccessError,
  type RepositoryInput,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import type {
  PreferenceUpdate,
  WorkspacePreferences,
} from "@workspace/core/workspace-preferences";
import { checkInlineComments, checkPullComments } from "./inline-comments";
import {
  checkPullDetails,
  checkPullFeedback,
  checkPullPage,
  isReviewResult,
  reviewScope,
} from "./review-payload";
import {
  readChatStream,
  readConnectionStream,
  readReviewStream,
} from "./stream";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class HttpApiClient implements ApiClient {
  constructor(private readonly transport: typeof fetch = fetch) {}

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const response = await this.transport.call(
      globalThis,
      `/api/${path}`,
      init,
    );
    if (!response.ok) {
      if (response.headers.get("Content-Type")?.includes("application/json")) {
        const detail = await response.json();
        if (typeof detail?.error === "string") {
          if (response.status === 412)
            throw new StaleFileDiffError(detail.error);
          if (detail.reconnect === true)
            throw new RepositoryAccessError(detail.error, response.status);
          if (detail.code === PullDetailError.code) {
            const cause = new PullDetailError();
            throw new HttpError(response.status, cause.message, { cause });
          }
          throw new HttpError(response.status, detail.error);
        }
      }
      throw new HttpError(
        response.status,
        `Request failed (HTTP ${response.status}).`,
      );
    }
    return response;
  }

  async status(): Promise<AuthStatus> {
    return (await this.request("auth", { cache: "no-store" })).json();
  }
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
    return (
      await this.request("repositories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      })
    ).json();
  }
  async removeRepository(url: string): Promise<void> {
    await this.request(`repositories?${new URLSearchParams({ url })}`, {
      method: "DELETE",
    });
  }
  async listPullRequests(
    url: string,
    page: number,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullPage> {
    return (
      await this.request(
        `repositories?${new URLSearchParams({ url, page: String(page), ...(model && { model }), ...(length && { length }) })}`,
        { cache: "no-store" },
      )
    )
      .json()
      .then(checkPullPage);
  }

  async getPullDetails(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
  ): Promise<ReviewedPullDetails> {
    const details: ReviewedPullDetails = await (
      await this.request(
        `repositories?${new URLSearchParams({ url, pull: String(number), ...(model && { model }), ...(length && { length }) })}`,
        { cache: "no-store" },
      )
    ).json();
    return checkPullDetails(details);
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

  async startGitHubSignIn(): Promise<GitHubChallenge> {
    return (await this.request("auth/github/start", { method: "POST" })).json();
  }
  async cancelGitHubSignIn() {
    await this.request("auth/github", { method: "DELETE" });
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
  async getDescriptionImage(
    url: string,
    number: number,
    key: string,
    signal: AbortSignal,
  ) {
    const response = await this.request(
      `repositories?${new URLSearchParams({ url, pull: String(number), image: key })}`,
      { cache: "no-store", signal },
    );
    return checkDescriptionImage(await response.json());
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
  async checkGitHubSignIn(): Promise<boolean> {
    return (await this.request("auth/github/check", { method: "POST" })).json();
  }

  async signIn(credentials: Credentials): Promise<void> {
    await this.request("auth", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
  }

  async signOut(): Promise<void> {
    await this.request("auth", { method: "DELETE" });
  }

  async testConnection(
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await this.request("connection", {
      method: "POST",
      headers: { Accept: "text/event-stream" },
      signal,
    });
    if (!response.body) throw new Error("Connection stream missing.");
    await readConnectionStream(response.body, onText);
  }
}
