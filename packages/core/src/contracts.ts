import type {
  CommentDraft,
  CommentTarget,
  RiskAssessment,
} from "./pull-requests";

export { appName, displayName } from "./constants";

import type { PullPage, RepositoryInput } from "./repositories";

export type Credentials =
  | { mode: "github"; token: string }
  | {
      mode: "byok";
      provider: "openai" | "anthropic" | "azure";
      baseUrl: string;
      apiKey: string;
      model: string;
    };

export type AuthStatus = {
  mode: "signed-out" | Credentials["mode"];
  githubInstallationUrl?: string;
};

export const githubDeviceUrl = "https://github.com/login/device";
export type GitHubChallenge = { userCode: string; intervalSeconds: number };

export interface AuthProvider {
  read(): Promise<Credentials | null>;
  write(credentials: Credentials | null): Promise<void>;
}

export interface AnalysisEngine {
  draftComment(
    target: CommentTarget,
    assessment: RiskAssessment,
  ): Promise<CommentDraft | null>;
  testConnection(
    credentials: Credentials,
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void>;
}

export interface ApiClient {
  connectRepository(input: RepositoryInput): Promise<string>;
  listPullRequests(url: string, page: number): Promise<PullPage>;
  status(): Promise<AuthStatus>;
  startGitHubSignIn(): Promise<GitHubChallenge>;
  checkGitHubSignIn(): Promise<boolean>;
  signIn(credentials: Credentials): Promise<void>;
  signOut(): Promise<void>;
  testConnection(
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void>;
}

// Electron can proxy callbacks across contextBridge, but not AbortSignal.
export interface DesktopBridge extends Omit<ApiClient, "testConnection"> {
  controlWindow(
    action: "minimize" | "toggle-maximize" | "close",
  ): Promise<void>;
  testConnection(
    onText: (text: string) => void,
    registerCancel: (cancel: () => void) => void,
  ): Promise<void>;
}

export function validateCredentials(input: unknown): Credentials {
  if (!input || typeof input !== "object")
    throw new Error("Invalid credentials");
  const value: Record<string, unknown> = { ...input };
  function field(key: string) {
    const s = value[key];
    if (typeof s !== "string" || !s.trim() || s.length > 8192)
      throw new Error(`Invalid ${key}`);
    return s.trim();
  }
  if (value.mode === "github") return { mode: "github", token: field("token") };
  const provider = value.provider;
  if (
    value.mode !== "byok" ||
    (provider !== "openai" && provider !== "azure" && provider !== "anthropic")
  )
    throw new Error("Invalid provider");
  const url = new URL(field("baseUrl"));
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Invalid base URL");
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    throw new Error("Remote providers require HTTPS");
  return {
    mode: "byok",
    provider,
    baseUrl: url.href.replace(/\/$/, ""),
    apiKey: field("apiKey"),
    model: field("model"),
  };
}
