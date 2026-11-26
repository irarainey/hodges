import type { DesktopBridge } from "@workspace/core/contracts";
import { contextBridge, ipcRenderer } from "electron";
import { channels } from "./channels";

const bridge: DesktopBridge = {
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
