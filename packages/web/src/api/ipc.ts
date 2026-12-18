import type {
  ApiClient,
  ChatDelta,
  Credentials,
  DesktopBridge,
  PullOpenUpdate,
  ReviewChatRequest,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
  ReviewSelection,
} from "@workspace/core/contracts";
import { checkCommitFiles } from "@workspace/core/contracts";
import {
  checkDescriptionImage,
  isDescriptionPreviewTag,
} from "@workspace/core/description-markdown";
import type { PullPage, RepositoryInput } from "@workspace/core/repositories";
import type { PreferenceUpdate } from "@workspace/core/workspace-preferences";
import {
  checkBranchComparison,
  checkBranchFileReview,
  checkBranchHead,
  checkBranchPage,
  checkBranchProgress,
  checkBranchReview,
  checkBranchTarget,
  checkPullTitle,
} from "./branch-payload";
import { checkInlineComments, checkPullComments } from "./inline-comments";
import { cancellable, progressiveRead, repositoryResult } from "./ipc-request";
import {
  checkPullDetails,
  checkPullFeedback,
  checkPullOpenPreview,
  checkPullPage,
} from "./pull-payload";
import {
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
    return repositoryResult(this.bridge.connectRepository(input));
  }
  removeRepository(url: string) {
    return this.bridge.removeRepository(url);
  }
  clearReviewData() {
    return this.bridge.clearReviewData();
  }
  listBranches(url: string, page: number | string, signal: AbortSignal) {
    return cancellable(signal, (register) =>
      repositoryResult(this.bridge.listBranches(url, page, register)),
    ).then(checkBranchPage);
  }
  getBranchHead(url: string, branch: string, signal: AbortSignal) {
    return cancellable(signal, (register) =>
      repositoryResult(this.bridge.getBranchHead(url, branch, register)),
    ).then((value) => checkBranchHead(value, url));
  }
  getBranchTarget(url: string, signal: AbortSignal) {
    return cancellable(signal, (register) =>
      repositoryResult(this.bridge.getBranchTarget(url, register)),
    ).then((value) => checkBranchTarget(value, url));
  }
  getBranchComparison(
    url: string,
    branch: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ) {
    return cancellable(signal, (register) =>
      repositoryResult(
        this.bridge.getBranchComparison(url, branch, register, model, length),
      ),
    ).then((value) => checkBranchComparison(value, branch, url));
  }
  generatePullTitle(
    url: string,
    branch: string,
    revision: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ) {
    return cancellable(signal, (register) =>
      repositoryResult(
        this.bridge.generatePullTitle(
          url,
          branch,
          revision,
          register,
          model,
          length,
        ),
      ),
    ).then(checkPullTitle);
  }
  reviewBranch(
    url: string,
    branch: string,
    revision: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    options?: Pick<ReviewOptions, "overviewOnly">,
    onProgress?: (event: ReviewProgress) => void,
  ) {
    return progressiveRead(
      signal,
      (register, receive) =>
        this.bridge.reviewBranch(
          url,
          branch,
          revision,
          register,
          model,
          length,
          options,
          receive,
        ),
      (value) => checkBranchReview(value, revision, url),
      (event: ReviewProgress) => checkBranchProgress(event, revision, url),
      onProgress,
    );
  }
  reviewBranchFile(
    url: string,
    branch: string,
    revision: string,
    path: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    onProgress?: (event: ReviewProgress) => void,
  ) {
    return progressiveRead(
      signal,
      (register, receive) =>
        this.bridge.reviewBranchFile(
          url,
          branch,
          revision,
          path,
          register,
          model,
          length,
          receive,
        ),
      (value) => checkBranchFileReview(value, path, url),
      (event: ReviewProgress) => checkBranchProgress(event, revision, url),
      onProgress,
    );
  }
  listPullRequests(
    url: string,
    page: number,
    model?: string,
    length?: ReviewLength,
    signal = new AbortController().signal,
    onPreview?: (page: PullPage) => void,
  ) {
    return progressiveRead(
      signal,
      (register, receive) =>
        this.bridge.listPullRequests(
          url,
          page,
          model,
          length,
          register,
          receive,
        ),
      checkPullPage,
      checkPullPage,
      onPreview,
    );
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
    return repositoryResult(
      this.bridge.getOpenPull(url, number, model, length),
    ).then(checkPullFeedback);
  }
  setReviewConcurrency(value: number) {
    return this.bridge.setReviewConcurrency(value);
  }
  reviewChat(
    url: string,
    subject: number | string,
    request: ReviewChatRequest,
    onText?: (delta: ChatDelta) => void,
  ) {
    // Message ports cannot clone Vue's reactive selection.
    const payload =
      request.action === "lines"
        ? { ...request, selection: { ...request.selection } }
        : request;
    return repositoryResult(
      this.bridge.reviewChat(url, subject, payload, onText),
    );
  }
  getPullDetails(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
    signal: AbortSignal = new AbortController().signal,
    onPreview?: (preview: PullOpenUpdate) => void,
  ) {
    return progressiveRead(
      signal,
      (register, receive) =>
        this.bridge.getPullDetails(
          url,
          number,
          model,
          length,
          register,
          receive,
        ),
      checkPullDetails,
      checkPullOpenPreview,
      onPreview,
    );
  }
  getFileChange(
    url: string,
    number: number,
    path: string,
    signal: AbortSignal,
  ) {
    return cancellable(signal, (register) =>
      repositoryResult(this.bridge.getFileChange(url, number, path, register)),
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
      cancellable(signal, (register) =>
        repositoryResult(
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
    return cancellable(signal, (register) =>
      repositoryResult(
        this.bridge.getInlineComments(url, number, revision, register),
      ),
    ).then(checkInlineComments);
  }
  getCommitFiles(
    url: string,
    number: number,
    commit: string,
    signal: AbortSignal,
  ) {
    return cancellable(signal, (register) =>
      repositoryResult(
        this.bridge.getCommitFiles(url, number, commit, register),
      ),
    ).then(checkCommitFiles);
  }
  getPullComments(url: string, number: number, signal: AbortSignal) {
    return cancellable(signal, (register) =>
      repositoryResult(this.bridge.getPullComments(url, number, register)),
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
    const result = await cancellable(signal, (register) =>
      repositoryResult(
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
    return cancellable(signal, (register) =>
      this.bridge.testConnection((text) => {
        if (!signal.aborted) onText(text);
      }, register),
    );
  }
}
