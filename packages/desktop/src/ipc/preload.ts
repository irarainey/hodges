import type {
  DesktopBridge,
  RepositoryReply,
  ReviewChatResult,
  ReviewModel,
} from "@workspace/core/contracts";
import type { WorkspacePreferences } from "@workspace/core/workspace-preferences";
import { contextBridge, ipcRenderer } from "electron";
import { channels, type InvokeChannel } from "./channels";

async function invoke(channel: InvokeChannel, ...args: [] | [unknown]) {
  const reply = await ipcRenderer.invoke(channel, ...args);
  if (
    reply &&
    typeof reply === "object" &&
    typeof reply.desktopError === "string"
  )
    throw new Error(reply.desktopError);
  return reply;
}

async function repositoryRequest<T>(
  channel:
    | typeof channels.getPreferences
    | typeof channels.updatePreferences
    | typeof channels.listReviewModels
    | typeof channels.reviewConcurrency
    | typeof channels.connectRepository
    | typeof channels.removeRepository
    | typeof channels.clearReviewData
    | typeof channels.reviewChat,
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
    if (started) ipcRenderer.send(channels.cancel, id);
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
} as const;

function progressiveRequest<P>(
  channel: keyof typeof eventChannels,
  input: object,
  register: (cb: () => void) => void,
  onEvent?: (event: P) => void,
) {
  const events = eventChannels[channel];
  return cancellable(register, async (id, cancelled) => {
    const receive = (_: unknown, request: unknown, value: P) => {
      if (!cancelled() && request === id) onEvent?.(value);
    };
    if (onEvent) ipcRenderer.on(events, receive);
    try {
      return await invoke(channel, {
        ...input,
        id,
        stream: !!onEvent,
      });
    } finally {
      if (onEvent) ipcRenderer.removeListener(events, receive);
    }
  });
}

const bridge: DesktopBridge = {
  getDiagnostics: () => invoke(channels.getDiagnostics),
  chooseDiagnosticFolder: () => invoke(channels.chooseDiagnosticFolder),
  updateDiagnostics: (enabled, directory) =>
    invoke(channels.updateDiagnostics, { enabled, directory }),
  recordActivity: (record) => ipcRenderer.send(channels.recordActivity, record),
  getPreferences: () =>
    repositoryRequest<WorkspacePreferences | null>(
      channels.getPreferences,
      undefined,
    ),
  updatePreferences: (input) =>
    repositoryRequest<WorkspacePreferences>(channels.updatePreferences, input),
  setReviewConcurrency: (value) =>
    repositoryRequest<void>(channels.reviewConcurrency, value),
  listReviewModels: () =>
    repositoryRequest<ReviewModel[]>(channels.listReviewModels, undefined),
  connectRepository: (input) =>
    repositoryRequest<string>(channels.connectRepository, input),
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
  getBranchComparison: (url, branch, register, model, length) =>
    cancellable(register, (id) =>
      invoke(channels.getBranchComparison, { url, branch, id, model, length }),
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
  reviewBranchFile: (url, branch, revision, path, register, model, length) =>
    cancellable(register, (id) =>
      invoke(channels.reviewBranchFile, {
        url,
        branch,
        revision,
        path,
        model,
        length,
        id,
      }),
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
      return repositoryRequest<ReviewChatResult>(channels.reviewChat, input);
    const streamId = crypto.randomUUID();
    const receive = (_: unknown, id: unknown, delta: unknown) => {
      if (id === streamId && (delta === null || typeof delta === "string"))
        onText(delta);
    };
    ipcRenderer.on(channels.chatText, receive);
    try {
      return await repositoryRequest<ReviewChatResult>(channels.reviewChat, {
        ...input,
        streamId,
      });
    } finally {
      ipcRenderer.removeListener(channels.chatText, receive);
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
        const receive = (_event: unknown, request: unknown, text: unknown) => {
          if (!cancelled && request === id && typeof text === "string") {
            onText(text);
          }
        };
        try {
          ipcRenderer.on(channels.text, receive);
          await invoke(channels.test, id);
        } finally {
          ipcRenderer.removeListener(channels.text, receive);
        }
      },
    );
  },
};
contextBridge.exposeInMainWorld("desktopApi", bridge);
