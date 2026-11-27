import { githubAppSlug, githubClientId } from "./constants";
import type { AuthStatus, Credentials, GitHubChallenge } from "./contracts";

export class GitHubLoginError extends Error {}

function configuredClientId() {
  return process.env.GITHUB_CLIENT_ID?.trim() || githubClientId.trim();
}

export function githubInstallationUrl() {
  // Never send a different device-flow client's users to the bundled app.
  const slug =
    process.env.GITHUB_APP_SLUG?.trim() ||
    (configuredClientId() === githubClientId.trim() ? githubAppSlug : "");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return undefined;
  return `https://github.com/apps/${slug}/installations/new`;
}

export async function authStatus(
  credentials?: Credentials | null,
): Promise<AuthStatus> {
  if (!credentials) return { mode: "signed-out" };
  if (credentials.mode === "byok")
    return {
      mode: "byok",
      model: credentials.model,
      provider: credentials.provider,
    };
  const status: AuthStatus = {
    mode: "github",
    githubInstallationUrl: githubInstallationUrl(),
  };
  // Resolve the display name with the model credential, not a repository grant.
  try {
    const response = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${credentials.token}`,
        Accept: "application/vnd.github+json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) {
      const { login } = await response.json();
      if (typeof login === "string" && /^[a-z\d_-]{1,100}$/i.test(login))
        status.login = login;
    }
  } catch {
    // An offline profile lookup must not invalidate a saved sign-in.
  }
  return status;
}

async function post(path: string, fields: Record<string, string>) {
  const response = await fetch(`https://github.com/login/${path}`, {
    method: "POST",
    headers: { Accept: "application/json" },
    cache: "no-store",
    body: new URLSearchParams(fields),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new GitHubLoginError("GitHub sign-in is unavailable.");
  return response.json();
}

export class GitHubLogin {
  private nextPoll: number;
  private finished = false;

  private constructor(
    private readonly clientId: string,
    private readonly deviceCode: string,
    private readonly expires: number,
    readonly challenge: GitHubChallenge,
  ) {
    this.nextPoll = Date.now() + challenge.intervalSeconds * 1000;
  }

  static async start(clientId = configuredClientId()) {
    if (!clientId)
      throw new GitHubLoginError(
        "GitHub sign-in is not configured. Set githubClientId in app.config.json before building, or set GITHUB_CLIENT_ID on the host and restart Hodges.",
      );
    const data = await post("device/code", { client_id: clientId });
    if (
      typeof data?.device_code !== "string" ||
      !data.device_code ||
      typeof data.user_code !== "string" ||
      !data.user_code ||
      !Number.isSafeInteger(data.expires_in) ||
      data.expires_in <= 0 ||
      !Number.isSafeInteger(data.interval ?? 5) ||
      (data.interval ?? 5) <= 0
    )
      throw new GitHubLoginError(
        "GitHub did not issue a sign-in code. Check the app's device flow settings.",
      );
    return new GitHubLogin(
      clientId,
      data.device_code,
      Date.now() + data.expires_in * 1000,
      {
        userCode: data.user_code,
        intervalSeconds: data.interval ?? 5,
        expiresInSeconds: data.expires_in,
      },
    );
  }

  userCodeForCopy(displayedCode: unknown) {
    if (
      this.finished ||
      Date.now() >= this.expires ||
      this.challenge.userCode !== displayedCode
    )
      throw new GitHubLoginError("This sign-in code is no longer current.");
    return this.challenge.userCode;
  }

  async check(): Promise<Extract<Credentials, { mode: "github" }> | null> {
    if (this.finished || Date.now() >= this.expires)
      throw new GitHubLoginError("GitHub sign-in expired. Start again.");
    if (Date.now() < this.nextPoll) return null;
    this.nextPoll = Infinity;
    try {
      const data = await post("oauth/access_token", {
        client_id: this.clientId,
        device_code: this.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
      if (data?.error === "authorization_pending") return null;
      if (data?.error === "slow_down") {
        this.challenge.intervalSeconds += 5;
        return null;
      }
      this.finished = true;
      if (data?.error === "access_denied")
        throw new GitHubLoginError("GitHub sign-in was declined.");
      if (data?.error === "expired_token")
        throw new GitHubLoginError("GitHub sign-in expired. Start again.");
      if (
        data?.error ||
        typeof data?.access_token !== "string" ||
        !data.access_token
      )
        throw new GitHubLoginError("GitHub sign-in failed. Start again.");
      return { mode: "github", token: data.access_token };
    } finally {
      this.nextPoll = Date.now() + this.challenge.intervalSeconds * 1000;
    }
  }
}
