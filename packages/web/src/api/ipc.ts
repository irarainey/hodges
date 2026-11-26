import type {
  ApiClient,
  Credentials,
  DesktopBridge,
} from "@workspace/core/contracts";
import type { RepositoryInput } from "@workspace/core/repositories";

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
  connectRepository(input: RepositoryInput) {
    return this.bridge.connectRepository(input);
  }
  listPullRequests(url: string, page: number) {
    return this.bridge.listPullRequests(url, page);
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
