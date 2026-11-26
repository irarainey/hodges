import type {
  ApiClient,
  Credentials,
  DesktopBridge,
} from "@workspace/core/contracts";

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

  startGitHubSignIn() {
    return this.bridge.startGitHubSignIn();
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
    signal.throwIfAborted();
    let cancel: (() => void) | undefined;
    try {
      await this.bridge.testConnection(
        (text) => {
          if (!signal.aborted) onText(text);
        },
        (callback) => {
          cancel = callback;
          if (signal.aborted) callback();
          else signal.addEventListener("abort", callback, { once: true });
        },
      );
      signal.throwIfAborted();
    } finally {
      if (cancel) signal.removeEventListener("abort", cancel);
    }
  }
}
