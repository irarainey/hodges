import {
  GitHubLoginError,
  GitHubReconnectError,
  githubRequest,
} from "../auth/github-login";
import type { Credentials } from "../contracts/account";
import { recordRepositoryContext } from "../observability/host-diagnostics";
import { parseRepository, type RepositoryGrant } from "./address";
import { RepositoryAccessError, RepositoryError } from "./errors";
import { explainGitHub404 } from "./github-access";
import { providerRateLimit, RepositoryRateLimitError } from "./rate-limit";

function checkGitHubAccess(response: Response, auth: RepositoryGrant["auth"]) {
  const { status } = response;
  if (status === 401) {
    throw new RepositoryAccessError(
      auth === "github"
        ? "GitHub no longer accepts this sign-in (HTTP 401). Choose Reconnect GitHub in Preferences → Account, or use a separate repository token."
        : "GitHub rejected the repository token (HTTP 401). Check whether it was copied correctly, expired or revoked.",
      status,
    );
  }
  if (status === 403 || status === 404) {
    const reason =
      status === 404
        ? "GitHub could not find the repository or this credential cannot see it (HTTP 404). Check the repository URL."
        : "GitHub denied access to pull requests (HTTP 403).";
    const remedy =
      auth === "github"
        ? "Check that the Hodges GitHub App is installed on the repository owner's account, includes this repository, and has Pull requests: Read-only. Then retry, or use a separate repository token."
        : "Check the token's resource owner, selected repository and Pull requests: Read-only permission. An organisation may also require approval.";
    throw new RepositoryAccessError(`${reason} ${remedy}`, status);
  }
}

// Only send individual representation validators, never a wildcard, list,
// malformed provider header, or an arbitrarily large value from storage.
export function isEntityTag(tag: unknown): tag is string {
  return (
    typeof tag === "string" &&
    tag.length <= 256 &&
    /^(?:W\/)?"[\x21\x23-\x7e]*"$/u.test(tag)
  );
}

export function confirmsEntityTag(response: Response, expected: string) {
  const tag = response.headers.get("etag");
  return (
    response.status === 304 &&
    (tag === null || tag.replace(/^W\//u, "") === expected.replace(/^W\//u, ""))
  );
}

export function repositoryReader(
  grant: RepositoryGrant,
  credentials: Credentials,
  lifetime?: AbortSignal,
  onRequest?: () => void,
) {
  const repo = parseRepository(grant.url);
  recordRepositoryContext(repo.provider, grant.auth, credentials);
  const api = new URL(repo.endpoint);
  const github = repo.provider === "github";
  const gitlab = repo.provider === "gitlab";
  const token =
    grant.auth === "token"
      ? grant.token
      : github && credentials.mode === "github"
        ? credentials.token
        : null;
  if (!token)
    throw new RepositoryAccessError(
      "Reconnect this repository using a read-only token.",
    );
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(gitlab
      ? { "PRIVATE-TOKEN": token }
      : {
          Authorization: github
            ? `Bearer ${token}`
            : `Basic ${btoa(`:${token}`)}`,
        }),
    "User-Agent": "Hodges",
  };
  // One reader serves one operation. In-flight siblings may finish, but no
  // optional read, fallback or token-renewal retry should start after a throttle.
  let rateLimit: RepositoryRateLimitError | undefined;
  async function request(
    endpoint: URL,
    ifNoneMatch?: string,
    accept?: "application/vnd.github.raw+json" | "application/octet-stream",
    method: "GET" | "HEAD" = "GET",
  ) {
    // Keep the checked destination independent of the caller during token renewal.
    const destination = new URL(endpoint.href);
    if (
      destination.protocol !== "https:" ||
      destination.origin !== api.origin ||
      destination.username ||
      destination.password ||
      (gitlab &&
        destination.pathname !== "/api/v4/user" &&
        destination.pathname !== api.pathname &&
        !destination.pathname.startsWith(`${api.pathname}/`))
    )
      throw new RepositoryError("Invalid repository API destination.");
    if (ifNoneMatch !== undefined && !isEntityTag(ifNoneMatch))
      throw new RepositoryError("Invalid provider cache validator.");
    const timeout = AbortSignal.timeout(15000);
    const init = {
      method,
      redirect: "error",
      headers: {
        ...headers,
        ...(accept && { Accept: accept }),
        ...(ifNoneMatch && { "If-None-Match": ifNoneMatch }),
      },
      signal: lifetime ? AbortSignal.any([lifetime, timeout]) : timeout,
    } satisfies RequestInit;
    let response: Response;
    try {
      const send = () => {
        if (rateLimit) throw rateLimit;
        onRequest?.();
        return fetch(destination, init);
      };
      response =
        github && grant.auth === "github" && credentials.mode === "github"
          ? await githubRequest(credentials, (current) => {
              Object.assign(init.headers, {
                Authorization: `Bearer ${current}`,
              });
              return send();
            })
          : await send();
    } catch (error) {
      if (error instanceof RepositoryRateLimitError) throw error;
      if (error instanceof GitHubReconnectError)
        throw new RepositoryAccessError(error.message, undefined, {
          cause: error,
        });
      if (error instanceof GitHubLoginError)
        throw new RepositoryError(error.message, undefined, { cause: error });
      throw new RepositoryError(
        "Could not reach the repository provider. Check the connection and try again.",
        undefined,
        { cause: error },
      );
    }
    const limited = providerRateLimit(response, github);
    if (limited) {
      if (!rateLimit || limited.retryAt > rateLimit.retryAt)
        rateLimit = limited;
      throw rateLimit;
    }
    if (
      github &&
      response.status === 404 &&
      destination.pathname !== `${api.pathname}/pulls`
    )
      throw new RepositoryError(
        "GitHub could not find this pull request or its details.",
        response.status,
      );
    if (github && grant.auth === "github" && response.status === 404) {
      const diagnostic = await explainGitHub404(
        repo.label,
        init,
        response.headers.get("x-github-request-id"),
      );
      if (diagnostic.reconnect)
        throw new RepositoryAccessError(diagnostic.message);
      throw new RepositoryError(diagnostic.message);
    }
    if (github) checkGitHubAccess(response, grant.auth);
    else if (gitlab && [401, 403, 404].includes(response.status))
      throw new RepositoryAccessError(
        `GitLab could not read this resource (HTTP ${response.status}). Check the project address and the token's expiry, project access and read_api scope.`,
        response.status,
      );
    else if ([401, 403, 404, 203].includes(response.status))
      throw new RepositoryAccessError(
        "Cannot read this repository. Check its URL and read permission, or reconnect with a read-only token.",
        response.status,
      );
    if (ifNoneMatch && response.status === 304) return response;
    if (accept && response.status === 206)
      throw new RepositoryError(
        "The provider returned only part of the requested file.",
        206,
      );
    if (!response.ok)
      throw new RepositoryError(
        `Repository provider returned HTTP ${response.status}. Try again later.`,
        response.status,
      );
    return response;
  }
  async function get(endpoint: URL) {
    const response = await request(endpoint);
    let data: unknown;
    try {
      data = await response.json();
    } catch (error) {
      throw new RepositoryError(
        "Expected repository data. Check the token and repository address.",
        undefined,
        { cause: error },
      );
    }
    return { data, headers: response.headers };
  }
  async function pullsUrl() {
    if (github) return new URL(`${repo.endpoint}/pulls`);
    if (gitlab) return new URL(`${repo.endpoint}/merge_requests`);
    // The web URL names the repository; the PR API identifies it by GUID.
    const metadata = new URL(repo.endpoint);
    metadata.searchParams.set("api-version", "7.1");
    const { data } = await get(metadata);
    if (
      !data ||
      typeof data !== "object" ||
      !("id" in data) ||
      typeof data.id !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.id)
    )
      throw new RepositoryError(
        "Azure DevOps did not return a repository ID. Check the repository URL.",
      );
    return new URL(`${data.id}/pullrequests`, metadata);
  }
  return {
    github,
    get rateLimit() {
      return rateLimit;
    },
    ...(gitlab && { gitlab: true as const }),
    get,
    request,
    pullsUrl,
  };
}
