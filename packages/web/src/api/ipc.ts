import type {
  ApiClient,
  ChatDelta,
  Credentials,
  DesktopBridge,
  RepositoryReply,
  ReviewChatRequest,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
  ReviewSelection,
} from "@workspace/core/contracts";
import {
  checkDescriptionImage,
  isDescriptionPreviewTag,
} from "@workspace/core/description-markdown";
import {
  PullDetailError,
  RepositoryAccessError,
  type RepositoryInput,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import type { PreferenceUpdate } from "@workspace/core/workspace-preferences";
import { checkInlineComments, checkPullComments } from "./inline-comments";
import {
  checkPullDetails,
  checkPullFeedback,
  checkPullPage,
  isReviewProgress,
  isReviewResult,
  reviewScope,
} from "./review-payload";

declare global {
  interface Window {
    desktopApi?: DesktopBridge;
  }
}

export class IpcApiClient implements ApiClient {
  constructor(private readonly bridge: DesktopBridge) {}

  status() {
    return this.bridge.status();
  }
  getPreferences() {
    return this.bridge.getPreferences();
  }
  updatePreferences(input: PreferenceUpdate) {
    return this.bridge.updatePreferences(input);
  }
  connectRepository(input: RepositoryInput) {
    return this.bridge.connectRepository(input);
  }
  removeRepository(url: string) {
    return this.bridge.removeRepository(url);
  }
  private async repositoryResult<T>(request: Promise<RepositoryReply<T>>) {
    const reply = await request;
    if ("value" in reply) return reply.value;
    if (reply.reconnect) throw new RepositoryAccessError(reply.error);
    if (reply.staleFileDiff) throw new StaleFileDiffError(reply.error);
    if (reply.code === PullDetailError.code) throw new PullDetailError();
    throw new Error(reply.error);
  }
  listPullRequests(
    url: string,
    page: number,
    model?: string,
    length?: ReviewLength,
  ) {
    return this.repositoryResult(
      this.bridge.listPullRequests(url, page, model, length),
    ).then(checkPullPage);
  }
  listReviewModels() {
    return this.bridge.listReviewModels();
  }
  getOpenPull(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
  ) {
    return this.repositoryResult(
      this.bridge.getOpenPull(url, number, model, length),
    ).then(checkPullFeedback);
  }
  setReviewConcurrency(value: number) {
    return this.bridge.setReviewConcurrency(value);
  }
  reviewChat(
    url: string,
    number: number,
    request: ReviewChatRequest,
    onText?: (delta: ChatDelta) => void,
  ) {
    // Electron cannot clone Vue's reactive selection across the desktop bridge.
    const payload =
      request.action === "lines"
        ? { ...request, selection: { ...request.selection } }
        : request;
    return this.bridge.reviewChat(url, number, payload, onText);
  }
  async getPullDetails(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
  ) {
    const details = await this.repositoryResult(
      this.bridge.getPullDetails(url, number, model, length),
    );
    return checkPullDetails(details);
  }
  getFileChange(
    url: string,
    number: number,
    path: string,
    signal: AbortSignal,
  ) {
    return this.cancellable(signal, (register) =>
      this.repositoryResult(
        this.bridge.getFileChange(url, number, path, register),
      ),
    );
  }
  async getDescriptionImage(
    url: string,
    number: number,
    key: string,
    signal: AbortSignal,
    fresh?: boolean,
    onCached?: (preview: string) => void,
  ) {
    const read = (cache?: "cached-first" | { tag: string }) =>
      this.cancellable(signal, (register) =>
        this.repositoryResult(
          this.bridge.getDescriptionImage(
            url,
            number,
            key,
            register,
            fresh,
            cache,
          ),
        ),
      );
    const result = await read(!fresh && onCached ? "cached-first" : undefined);
    if (
      !fresh &&
      onCached &&
      result &&
      typeof result === "object" &&
      isDescriptionPreviewTag(result.tag)
    ) {
      const cached = checkDescriptionImage(result.cached);
      signal.throwIfAborted();
      onCached(cached);
      const updated = await read({ tag: result.tag });
      return updated === null ? cached : checkDescriptionImage(updated);
    }
    return checkDescriptionImage(result);
  }
  getInlineComments(
    url: string,
    number: number,
    revision: string,
    signal: AbortSignal,
  ) {
    return this.cancellable(signal, (register) =>
      this.repositoryResult(
        this.bridge.getInlineComments(url, number, revision, register),
      ),
    ).then(checkInlineComments);
  }
  getPullComments(url: string, number: number, signal: AbortSignal) {
    return this.cancellable(signal, (register) =>
      this.repositoryResult(this.bridge.getPullComments(url, number, register)),
    ).then(checkPullComments);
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
  ) {
    let invalidProgress = false;
    const result = await this.cancellable(signal, (register) =>
      this.repositoryResult(
        this.bridge.summarisePull(
          url,
          number,
          register,
          selection,
          model,
          length,
          options,
          onProgress &&
            ((event) => {
              if (signal.aborted || invalidProgress) return;
              if (!isReviewProgress(event)) invalidProgress = true;
              else onProgress(event);
            }),
        ),
      ),
    );
    if (invalidProgress) throw new Error("Invalid review event.");
    if (!isReviewResult(result, reviewScope(selection)))
      throw new Error("Invalid review result.");
    return result;
  }

  startGitHubSignIn() {
    return this.bridge.startGitHubSignIn();
  }
  cancelGitHubSignIn() {
    return this.bridge.cancelGitHubSignIn();
  }

  checkGitHubSignIn() {
    return this.bridge.checkGitHubSignIn();
  }

  signIn(credentials: Credentials) {
    return this.bridge.signIn(credentials);
  }

  signOut() {
    return this.bridge.signOut();
  }

  async testConnection(onText: (text: string) => void, signal: AbortSignal) {
    return this.cancellable(signal, (register) =>
      this.bridge.testConnection((text) => {
        if (!signal.aborted) onText(text);
      }, register),
    );
  }
  private async cancellable<T>(
    signal: AbortSignal,
    run: (register: (cancel: () => void) => void) => Promise<T>,
  ) {
    signal.throwIfAborted();
    let cancel: (() => void) | undefined;
    try {
      const result = await run((callback) => {
        cancel = callback;
        if (signal.aborted) callback();
        else signal.addEventListener("abort", callback, { once: true });
      });
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      if (cancel) signal.removeEventListener("abort", cancel);
    }
  }
}
