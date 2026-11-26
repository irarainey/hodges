import type {
  DesktopBridge,
  ReviewedPullDetails,
  ReviewModel,
  ReviewProgress,
  ReviewResult,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { PullPage, PullSummary } from "@workspace/core/repositories";
import { contextBridge, ipcRenderer } from "electron";
import { channels, type RepositoryReply } from "./channels";

async function repositoryRequest<T>(
  channel:
    | typeof channels.listReviewModels
    | typeof channels.reviewConcurrency
    | typeof channels.connectRepository
    | typeof channels.removeRepository
    | typeof channels.listPullRequests
    | typeof channels.getOpenPull
    | typeof channels.getPullDetails
    | typeof channels.getFileChange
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
  setReviewConcurrency: (value) =>
    repositoryRequest<void>(channels.reviewConcurrency, value),
  listReviewModels: () =>
    repositoryRequest<ReviewModel[]>(channels.listReviewModels, undefined),
  connectRepository: (input) =>
    repositoryRequest<string>(channels.connectRepository, input),
  removeRepository: (url) =>
    repositoryRequest<void>(channels.removeRepository, url),
  listPullRequests: (url, page, model, length) =>
    repositoryRequest<PullPage>(channels.listPullRequests, {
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
    repositoryRequest<PullSummary | null>(channels.getOpenPull, {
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
  summarisePull: (
    url,
    number,
    register,
    file,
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
          ...(file && { file }),
          ...(model !== undefined && { model }),
          length,
          concurrency: options?.concurrency,
          snapshot: options?.snapshot,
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
