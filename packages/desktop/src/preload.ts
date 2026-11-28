import type {
  DesktopBridge,
  RepositoryReply,
  ReviewChatResult,
  ReviewedPullDetails,
  ReviewModel,
  ReviewProgress,
  ReviewResult,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { WorkspacePreferences } from "@workspace/core/workspace-preferences";
import { contextBridge, ipcRenderer } from "electron";
import { channels } from "./channels";

async function repositoryRequest<T>(
  channel:
    | typeof channels.getPreferences
    | typeof channels.updatePreferences
    | typeof channels.listReviewModels
    | typeof channels.reviewConcurrency
    | typeof channels.connectRepository
    | typeof channels.removeRepository
    | typeof channels.getPullDetails
    | typeof channels.getFileChange
    | typeof channels.reviewChat
    | typeof channels.summarisePull,
  input: unknown,
): Promise<T> {
  const reply: RepositoryReply<T> = await ipcRenderer.invoke(channel, input);
  if ("error" in reply) throw new Error(reply.error);
  return reply.value;
}

async function cancellable<T>(
  register: (cb: () => void) => void,
  run: (id: string) => Promise<T>,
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
    return await run(id);
  } finally {
    started = false;
  }
}

const bridge: DesktopBridge = {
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
  listPullRequests: (url, page, model, length) =>
    ipcRenderer.invoke(channels.listPullRequests, {
      url,
      page,
      model,
      length,
    }),
  getPullDetails: (url, number, model, length) =>
    repositoryRequest<ReviewedPullDetails>(channels.getPullDetails, {
      url,
      number,
      model,
      length,
    }),
  getOpenPull: (url, number, model, length) =>
    ipcRenderer.invoke(channels.getOpenPull, {
      url,
      number,
      model,
      length,
    }),
  getFileChange: (url, number, path, register) =>
    cancellable(register, (id) =>
      repositoryRequest<FileChange>(channels.getFileChange, {
        url,
        number,
        path,
        id,
      }),
    ),
  async reviewChat(url, number, request, onText) {
    const input = { url, number, request };
    if (request.action !== "ask" || !onText)
      return repositoryRequest<ReviewChatResult>(channels.reviewChat, input);
    const streamId = crypto.randomUUID();
    const receive = (_: unknown, id: unknown, delta: unknown) => {
      if (id === streamId && typeof delta === "string") onText(delta);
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
    cancellable(register, async (id) => {
      const receive = (_: unknown, request: unknown, event: ReviewProgress) => {
        if (request === id) onProgress?.(event);
      };
      if (onProgress) ipcRenderer.on(channels.progress, receive);
      try {
        return await repositoryRequest<ReviewResult>(channels.summarisePull, {
          url,
          number,
          id,
          ...(selection &&
            ("commit" in selection
              ? { commit: selection.commit }
              : { file: selection })),
          ...(model !== undefined && { model }),
          length,
          concurrency: options?.concurrency,
          snapshot: options?.snapshot,
          ...(options?.fresh && { fresh: true }),
          ...(onProgress && { stream: true }),
        });
      } finally {
        if (onProgress) ipcRenderer.removeListener(channels.progress, receive);
      }
    }),
  controlWindow: (action) => ipcRenderer.invoke(channels.windowControl, action),
  status: () => ipcRenderer.invoke(channels.status),
  signIn: (credentials) => ipcRenderer.invoke(channels.signIn, credentials),
  startGitHubSignIn: () => ipcRenderer.invoke(channels.startGitHub),
  copyGitHubUserCode: (displayedCode) =>
    ipcRenderer.invoke(channels.copyGitHubUserCode, displayedCode),
  checkGitHubSignIn: () => ipcRenderer.invoke(channels.checkGitHub),
  cancelGitHubSignIn: () => ipcRenderer.invoke(channels.cancelGitHub),
  signOut: () => ipcRenderer.invoke(channels.signOut),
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
          await ipcRenderer.invoke(channels.test, id);
        } finally {
          ipcRenderer.removeListener(channels.text, receive);
        }
      },
    );
  },
};
contextBridge.exposeInMainWorld("desktopApi", bridge);
