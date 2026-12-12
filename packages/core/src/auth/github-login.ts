import { githubAppSlug, githubClientId } from "../config/app";
import type {
  AuthStatus,
  Credentials,
  GitHubChallenge,
} from "../contracts/account";
import {
  recordAccountContext,
  recordHandledException,
} from "../observability/host-diagnostics";
import type { RepositoryGrant } from "../repository/address";

export class GitHubLoginError extends Error {}

export class GitHubReconnectError extends GitHubLoginError {
  constructor() {
    super(
      "GitHub no longer accepts this sign-in. Open Preferences → Account and choose Reconnect GitHub.",
    );
  }
}

type GitHubCredential = Extract<Credentials, { mode: "github" }>;
export type DeviceCredentials = GitHubCredential & {
  refresh?: {
    clientId: string;
    token: string;
    accessExpiresAt?: number;
    expiresAt?: number;
  };
};

function expiry(seconds: unknown) {
  if (seconds === undefined) return undefined;
  if (
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    seconds <= 0
  )
    throw new GitHubLoginError("GitHub returned an invalid token lifetime.");
  return Date.now() + seconds * 1000;
}

function deviceCredentials(
  data: Record<string, unknown>,
  clientId: string,
): DeviceCredentials {
  if (typeof data.access_token !== "string" || !data.access_token)
    throw new GitHubLoginError("GitHub sign-in failed. Start again.");
  const credentials: DeviceCredentials = {
    mode: "github",
    token: data.access_token,
  };
  if (data.refresh_token !== undefined) {
    if (typeof data.refresh_token !== "string" || !data.refresh_token)
      throw new GitHubLoginError("GitHub returned an invalid refresh token.");
    credentials.refresh = {
      clientId,
      token: data.refresh_token,
      accessExpiresAt: expiry(data.expires_in),
      expiresAt: expiry(data.refresh_token_expires_in),
    };
  }
  return credentials;
}

type SaveRotation = (
  previous: DeviceCredentials,
  next: DeviceCredentials,
) => Promise<void>;
// Concurrent requests share a single refresh; publish the rotated pair only after saving it.
export class GitHubConnection {
  readonly mode = "github";
  #saved: DeviceCredentials;
  #pending?: Promise<string>;
  #rejected = false;
  #persist?: SaveRotation;
  constructor(saved: DeviceCredentials, persist?: SaveRotation) {
    this.#saved = saved;
    this.#persist = persist;
  }
  get token() {
    return this.#saved.token;
  }
  async currentToken(rejected?: string): Promise<string> {
    const previous = this.#saved;
    const { refresh, token } = previous;
    if (this.#pending) return this.#pending;
    if (this.#rejected) throw new GitHubReconnectError();
    const due =
      refresh?.accessExpiresAt !== undefined &&
      refresh.accessExpiresAt <= Date.now() + 30_000;
    if (!refresh || (rejected === undefined ? !due : rejected !== token))
      return token;
    if (refresh.expiresAt && refresh.expiresAt <= Date.now())
      throw new GitHubReconnectError();
    const rotate = async () => {
      const data = await post("oauth/access_token", {
        client_id: refresh.clientId,
        grant_type: "refresh_token",
        refresh_token: refresh.token,
      });
      if (
        [
          "bad_refresh_token",
          "invalid_grant",
          "expired_token",
          "incorrect_client_credentials",
        ].includes(data?.error)
      ) {
        this.#rejected = true;
        throw new GitHubReconnectError();
      }
      if (!data?.refresh_token || data.error)
        throw new GitHubLoginError(
          "GitHub could not renew this sign-in. Retry or reconnect GitHub.",
        );
      const next = deviceCredentials(data, refresh.clientId);
      await this.#persist?.(previous, next);
      this.#saved = next;
      return next.token;
    };
    this.#pending = rotate().finally(() => {
      this.#pending = undefined;
    });
    return this.#pending;
  }
}

export async function githubRequest(
  credentials: GitHubCredential,
  send: (token: string) => Promise<Response>,
) {
  if (!(credentials instanceof GitHubConnection))
    return send(credentials.token);
  const token = await credentials.currentToken();
  const response = await send(token);
  if (response.status !== 401) return response;
  const renewed = await credentials.currentToken(token);
  return renewed !== token ? send(renewed) : response;
}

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
  grants: readonly RepositoryGrant[] = [],
): Promise<AuthStatus> {
  recordAccountContext(credentials);
  if (!credentials) return { mode: "signed-out" };
  const tokenRepositories = grants.flatMap((grant) =>
    grant.auth === "token" ? [grant.url] : [],
  );
  const repositories = grants.length
    ? {
        connectedRepositories: grants.map(({ url }) => url),
        ...(tokenRepositories.length && { tokenRepositories }),
      }
    : {};
  if (credentials.mode === "byok")
    return {
      mode: "byok",
      model: credentials.model,
      provider: credentials.provider,
      ...repositories,
    };
  const status: AuthStatus = {
    mode: "github",
    githubInstallationUrl: githubInstallationUrl(),
    ...repositories,
  };
  // Resolve the display name with the model credential, not a repository grant.
  try {
    const response = await githubRequest(credentials, (token) =>
      fetch("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      }),
    );
    if (response.status === 401) status.needsReconnect = true;
    if (response.ok) {
      const { login } = await response.json();
      if (typeof login === "string" && /^[a-z\d_-]{1,100}$/i.test(login))
        status.login = login;
    }
  } catch (error) {
    if (error instanceof GitHubReconnectError) status.needsReconnect = true;
    recordHandledException("account-profile", error);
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
  if (
    !response.ok &&
    !(
      fields.grant_type === "refresh_token" &&
      [400, 401].includes(response.status)
    )
  )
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

  async check(): Promise<DeviceCredentials | null> {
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
      if (!data || data.error)
        throw new GitHubLoginError("GitHub sign-in failed. Start again.");
      return deviceCredentials(data, this.clientId);
    } finally {
      this.nextPoll = Date.now() + this.challenge.intervalSeconds * 1000;
    }
  }
}
