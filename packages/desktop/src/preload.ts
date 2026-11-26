import type { DesktopBridge, PullReport } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { PullDetails } from "@workspace/core/pull-details";
import type { PullPage } from "@workspace/core/repositories";
import { contextBridge, ipcRenderer } from "electron";
import { channels, type RepositoryReply } from "./channels";

async function repositoryRequest<T>(
  channel:
    | typeof channels.connectRepository
    | typeof channels.listPullRequests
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
  connectRepository: (input) =>
    repositoryRequest<string>(channels.connectRepository, input),
  listPullRequests: (url, page) =>
    repositoryRequest<PullPage>(channels.listPullRequests, { url, page }),
  getPullDetails: (url, number) =>
    repositoryRequest<PullDetails>(channels.getPullDetails, { url, number }),
  getFileChange: (url, number, path, register) =>
    cancellable(register, (id) =>
      repositoryRequest<FileChange>(channels.getFileChange, {
        url,
        number,
        path,
        id,
      }),
    ),
  summarisePull: (url, number, register, file) =>
    cancellable(register, (id) =>
      repositoryRequest<PullReport>(channels.summarisePull, {
        url,
        number,
        id,
        ...(file && { file }),
      }),
    ),
  controlWindow: (action) => ipcRenderer.invoke(channels.windowControl, action),
  status: () => ipcRenderer.invoke(channels.status),
  signIn: (credentials) => ipcRenderer.invoke(channels.signIn, credentials),
  startGitHubSignIn: () => ipcRenderer.invoke(channels.startGitHub),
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
