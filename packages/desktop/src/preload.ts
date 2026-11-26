import type { DesktopBridge } from "@workspace/core/contracts";
import type { PullPage } from "@workspace/core/repositories";
import { contextBridge, ipcRenderer } from "electron";
import { channels, type RepositoryReply } from "./channels";

async function repositoryRequest<T>(
  channel: typeof channels.connectRepository | typeof channels.listPullRequests,
  input: unknown,
): Promise<T> {
  const reply: RepositoryReply<T> = await ipcRenderer.invoke(channel, input);
  if ("error" in reply) throw new Error(reply.error);
  return reply.value;
}

const bridge: DesktopBridge = {
  connectRepository: (input) =>
    repositoryRequest<string>(channels.connectRepository, input),
  listPullRequests: (url, page) =>
    repositoryRequest<PullPage>(channels.listPullRequests, { url, page }),
  controlWindow: (action) => ipcRenderer.invoke(channels.windowControl, action),
  status: () => ipcRenderer.invoke(channels.status),
  signIn: (credentials) => ipcRenderer.invoke(channels.signIn, credentials),
  startGitHubSignIn: () => ipcRenderer.invoke(channels.startGitHub),
  checkGitHubSignIn: () => ipcRenderer.invoke(channels.checkGitHub),
  signOut: () => ipcRenderer.invoke(channels.signOut),
  async testConnection(onText, registerCancel) {
    const id = crypto.randomUUID();
    let started = false;
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      if (started) ipcRenderer.send(channels.cancel, id);
    };
    const receive = (_event: unknown, request: unknown, text: unknown) => {
      if (!cancelled && request === id && typeof text === "string") {
        onText(text);
      }
    };
    try {
      registerCancel(cancel);
      if (cancelled) throw new Error("Connection test cancelled");
      ipcRenderer.on(channels.text, receive);
      started = true;
      await ipcRenderer.invoke(channels.test, id);
    } finally {
      started = false;
      ipcRenderer.removeListener(channels.text, receive);
    }
  },
};
contextBridge.exposeInMainWorld("desktopApi", bridge);
