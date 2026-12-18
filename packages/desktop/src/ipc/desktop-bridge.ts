import type {
  DesktopBridge,
  RepositoryReply,
  ReviewModel,
} from "@workspace/core/contracts";
import type { WorkspacePreferences } from "@workspace/core/workspace-preferences";
import { channels, type InvokeChannel } from "./channels";

export interface DesktopPort {
  invoke(channel: string, value?: unknown): Promise<unknown>;
  send(channel: string, value: unknown): void;
  subscribe<T>(
    channel: string,
    receive: (id: string, value: T) => void,
  ): () => void;
}

export function createDesktopBridge(port: DesktopPort): DesktopBridge {
  async function invoke<T>(
    channel: InvokeChannel,
    ...args: [] | [unknown]
  ): Promise<T> {
    const reply = await port.invoke(channel, ...args);
    if (
      reply &&
      typeof reply === "object" &&
      "desktopError" in reply &&
      typeof reply.desktopError === "string"
    )
      throw new Error(reply.desktopError);
    // The host owns replies; IpcApiClient checks structured repository payloads.
    return reply as T;
  }

  async function repositoryRequest<T>(
    channel:
      | typeof channels.getPreferences
      | typeof channels.updatePreferences
      | typeof channels.listReviewModels
      | typeof channels.reviewConcurrency
      | typeof channels.removeRepository
      | typeof channels.clearReviewData,
    input: unknown,
  ): Promise<T> {
    const reply: RepositoryReply<T> = await invoke(channel, input);
    if ("error" in reply) throw new Error(reply.error);
    return reply.value;
  }

  async function cancellable<T>(
    register: (cb: () => void) => void,
    run: (id: string, cancelled: () => boolean) => Promise<T>,
  ) {
    const id = crypto.randomUUID();
    let started = false,
      cancelled = false;
    register(() => {
      if (cancelled) return;
      cancelled = true;
      if (started) port.send(channels.cancel, id);
    });
    if (cancelled) throw new Error("Request cancelled");
    started = true;
    try {
      return await run(id, () => cancelled);
    } finally {
      started = false;
    }
  }

  const eventChannels = {
    [channels.listPullRequests]: channels.listPreview,
    [channels.getPullDetails]: channels.detailPreview,
    [channels.summarisePull]: channels.progress,
    [channels.reviewBranch]: channels.progress,
    [channels.reviewBranchFile]: channels.progress,
  } as const;

  function progressiveRequest<P, T>(
    channel: keyof typeof eventChannels,
    input: object,
    register: (cb: () => void) => void,
    onEvent?: (event: P) => void,
  ) {
    const events = eventChannels[channel];
    return cancellable(register, async (id, cancelled) => {
      const unsubscribe =
        onEvent &&
        port.subscribe<P>(events, (request, value) => {
          if (!cancelled() && request === id) onEvent(value);
        });
      try {
        return await invoke<T>(channel, {
          ...input,
          id,
          stream: !!onEvent,
        });
      } finally {
        unsubscribe?.();
      }
    });
  }

  return {
    getDiagnostics: () => invoke(channels.getDiagnostics),
    chooseDiagnosticFolder: () => invoke(channels.chooseDiagnosticFolder),
    updateDiagnostics: (enabled, directory) =>
      invoke(channels.updateDiagnostics, { enabled, directory }),
    recordActivity: (record) => port.send(channels.recordActivity, record),
    getPreferences: () =>
      repositoryRequest<WorkspacePreferences | null>(
        channels.getPreferences,
        undefined,
      ),
    updatePreferences: (input) =>
      repositoryRequest<WorkspacePreferences>(
        channels.updatePreferences,
        input,
      ),
    setReviewConcurrency: (value) =>
      repositoryRequest<void>(channels.reviewConcurrency, value),
    listReviewModels: () =>
      repositoryRequest<ReviewModel[]>(channels.listReviewModels, undefined),
    connectRepository: (input) => invoke(channels.connectRepository, input),
    removeRepository: (url) =>
      repositoryRequest<void>(channels.removeRepository, url),
    clearReviewData: () =>
      repositoryRequest<void>(channels.clearReviewData, undefined),
    listBranches: (url, page, register) =>
      cancellable(register, (id) =>
        invoke(channels.listBranches, { url, page, id }),
      ),
    getBranchHead: (url, branch, register) =>
      cancellable(register, (id) =>
        invoke(channels.getBranchHead, { url, branch, id }),
      ),
    getBranchTarget: (url, register) =>
      cancellable(register, (id) =>
        invoke(channels.getBranchTarget, { url, id }),
      ),
    getBranchComparison: (url, branch, register, model, length) =>
      cancellable(register, (id) =>
        invoke(channels.getBranchComparison, {
          url,
          branch,
          id,
          model,
          length,
        }),
      ),
    generatePullDraft: (url, branch, revision, register, model, length) =>
      cancellable(register, (id) =>
        invoke(channels.generatePullDraft, {
          url,
          branch,
          revision,
          id,
          model,
          length,
        }),
      ),
    reviewBranch: (
      url,
      branch,
      revision,
      register,
      model,
      length,
      options,
      onProgress,
    ) =>
      progressiveRequest(
        channels.reviewBranch,
        {
          url,
          branch,
          revision,
          model,
          length,
          overviewOnly: options?.overviewOnly,
        },
        register,
        onProgress,
      ),
    reviewBranchFile: (
      url,
      branch,
      revision,
      path,
      register,
      model,
      length,
      onProgress,
    ) =>
      progressiveRequest(
        channels.reviewBranchFile,
        { url, branch, revision, path, model, length },
        register,
        onProgress,
      ),
    listPullRequests: (url, page, model, length, register, onPreview) =>
      progressiveRequest(
        channels.listPullRequests,
        { url, page, model, length },
        register,
        onPreview,
      ),
    getPullDetails: (url, number, model, length, register, onDescription) =>
      progressiveRequest(
        channels.getPullDetails,
        { url, number, model, length },
        register,
        onDescription,
      ),
    getOpenPull: (url, number, model, length) =>
      invoke(channels.getOpenPull, {
        url,
        number,
        model,
        length,
      }),
    getDescriptionImage: (url, number, key, register, fresh, cache) =>
      cancellable(register, (id) =>
        invoke(channels.getDescriptionImage, {
          url,
          number,
          key,
          id,
          fresh,
          cache,
        }),
      ),
    getInlineComments: (url, number, revision, register) =>
      cancellable(register, (id) =>
        invoke(channels.getInlineComments, { url, number, revision, id }),
      ),
    getCommitFiles: (url, number, commit, register) =>
      cancellable(register, (id) =>
        invoke(channels.getCommitFiles, { url, number, commit, id }),
      ),
    getPullComments: (url, number, register) =>
      cancellable(register, (id) =>
        invoke(channels.getPullComments, { url, number, id }),
      ),
    getFileChange: (url, number, path, register) =>
      cancellable(register, (id) =>
        invoke(channels.getFileChange, {
          url,
          number,
          path,
          id,
        }),
      ),
    async reviewChat(url, subject, request, onText) {
      const input = {
        url,
        ...(typeof subject === "string"
          ? { branch: subject }
          : { number: subject }),
        request,
      };
      if (request.action !== "ask" || !onText)
        return invoke(channels.reviewChat, input);
      const streamId = crypto.randomUUID();
      const unsubscribe = port.subscribe(channels.chatText, (id, delta) => {
        if (id === streamId && (delta === null || typeof delta === "string"))
          onText(delta);
      });
      try {
        return await invoke(channels.reviewChat, {
          ...input,
          streamId,
        });
      } finally {
        unsubscribe();
      }
    },
    summarisePull: (
      url,
      number,
      register,
      selection,
      model,
      length,
      options,
      onProgress,
    ) =>
      progressiveRequest(
        channels.summarisePull,
        {
          url,
          number,
          ...(selection &&
            ("commit" in selection
              ? { commit: selection.commit }
              : { file: selection })),
          ...(model !== undefined && { model }),
          length,
          concurrency: options?.concurrency,
          snapshot: options?.snapshot,
          ...(options?.fresh && { fresh: true }),
          ...(options?.overviewOnly && { overviewOnly: true }),
          ...(options?.resumeDescription !== undefined && {
            resumeDescription: options.resumeDescription,
          }),
        },
        register,
        onProgress,
      ),
    controlWindow: (action) => invoke(channels.windowControl, action),
    status: () => invoke(channels.status),
    signIn: (credentials) => invoke(channels.signIn, credentials),
    startGitHubSignIn: () => invoke(channels.startGitHub),
    copyGitHubUserCode: (displayedCode) =>
      invoke(channels.copyGitHubUserCode, displayedCode),
    checkGitHubSignIn: () => invoke(channels.checkGitHub),
    cancelGitHubSignIn: () => invoke(channels.cancelGitHub),
    signOut: () => invoke(channels.signOut),
    async testConnection(onText, registerCancel) {
      let cancelled = false;
      await cancellable(
        (cancel) =>
          registerCancel(() => {
            cancelled = true;
            cancel();
          }),
        async (id) => {
          const unsubscribe = port.subscribe(channels.text, (request, text) => {
            if (!cancelled && request === id && typeof text === "string") {
              onText(text);
            }
          });
          try {
            await invoke(channels.test, id);
          } finally {
            unsubscribe();
          }
        },
      );
    },
  };
}
