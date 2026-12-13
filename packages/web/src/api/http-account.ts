import type {
  AuthStatus,
  Credentials,
  GitHubChallenge,
} from "@workspace/core/contracts";
import { HttpDescriptionImages } from "./http-description-images";
import { httpFailure } from "./http-error";
import { readConnectionStream } from "./stream";

export class HttpAccountClient {
  protected readonly descriptionImages = new HttpDescriptionImages(
    (path, init) => this.request(path, init, true),
  );
  protected readonly failure = (status: number, detail: unknown) => {
    if (status === 401) this.descriptionImages.clear();
    return httpFailure(status, detail);
  };
  constructor(private readonly transport: typeof fetch = fetch) {}

  protected async request(
    path: string,
    init?: RequestInit,
    allowNotModified = false,
  ): Promise<Response> {
    const response = await this.transport.call(
      globalThis,
      `/api/${path}`,
      init,
    );
    if (allowNotModified && response.status === 304) return response;
    if (!response.ok) {
      const detail = response.headers
        .get("Content-Type")
        ?.includes("application/json")
        ? await response.json()
        : undefined;
      throw this.failure(response.status, detail);
    }
    return response;
  }

  async status(): Promise<AuthStatus> {
    const status: AuthStatus = await (
      await this.request("auth", { cache: "no-store" })
    ).json();
    if (status.mode === "signed-out" || status.needsReconnect)
      this.descriptionImages.clear();
    return status;
  }

  async startGitHubSignIn(): Promise<GitHubChallenge> {
    return (await this.request("auth/github/start", { method: "POST" })).json();
  }
  async cancelGitHubSignIn() {
    await this.request("auth/github", { method: "DELETE" });
  }
  async checkGitHubSignIn(): Promise<boolean> {
    const approved: boolean = await (
      await this.request("auth/github/check", { method: "POST" })
    ).json();
    if (approved) this.descriptionImages.clear();
    return approved;
  }
  async signIn(credentials: Credentials): Promise<void> {
    await this.request("auth", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    this.descriptionImages.clear();
  }
  async signOut(): Promise<void> {
    await this.request("auth", { method: "DELETE" });
    this.descriptionImages.clear();
  }
  async testConnection(
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await this.request("connection", {
      method: "POST",
      headers: { Accept: "text/event-stream" },
      signal,
    });
    if (!response.body) throw new Error("Connection stream missing.");
    await readConnectionStream(response.body, onText);
  }
}
