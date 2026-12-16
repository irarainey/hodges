import {
  GitHubLoginError,
  GitHubReconnectError,
  githubRequest,
} from "../auth/github-login";
import type { Credentials } from "../contracts/account";
import { recordRepositoryContext } from "../observability/host-diagnostics";
import {
  type SourceReadObserver,
  trackSourceRead,
} from "../observability/source-read-metrics";
import { parseRepository, type RepositoryGrant } from "./address";
import { RepositoryAccessError, RepositoryError } from "./errors";
import { explainGitHub404 } from "./github-access";
import { providerHttpFailure } from "./provider-http";
import { RepositoryRateLimitError } from "./rate-limit";

// The REST comment list doesn't expose resolution. Keep the sole GraphQL
// operation fixed here: callers supply neither a query nor a destination.
const threadQuery = `query ReviewThreads($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        nodes { isResolved comments(first: 1) { nodes { fullDatabaseId } } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;

type FileAccept =
  | "application/vnd.github.raw+json"
  | "application/octet-stream";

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
  onRequest?: SourceReadObserver,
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
  function request(
    endpoint: URL,
    ifNoneMatch?: string,
    accept?: FileAccept,
    method: "GET" | "HEAD" = "GET",
  ) {
    return readResponse(endpoint, { method }, ifNoneMatch, accept);
  }
  async function readResponse(
    endpoint: URL,
    operation: { method: "GET" | "HEAD" } | { method: "POST"; body: string },
    ifNoneMatch?: string,
    accept?: FileAccept,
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
      ...operation,
      redirect: "error",
      headers: {
        ...headers,
        ...(operation.method === "POST" && {
          "Content-Type": "application/json",
        }),
        ...(accept && { Accept: accept }),
        ...(ifNoneMatch && { "If-None-Match": ifNoneMatch }),
      },
      signal: lifetime ? AbortSignal.any([lifetime, timeout]) : timeout,
    } satisfies RequestInit;
    let response: Response;
    try {
      const send = () => {
        if (rateLimit) throw rateLimit;
        return trackSourceRead(() => fetch(destination, init), onRequest);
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
    if (!response.ok) {
      const failure = providerHttpFailure(response, repo.provider, grant.auth);
      if (failure instanceof RepositoryRateLimitError) {
        if (!rateLimit || failure.retryAt > rateLimit.retryAt)
          rateLimit = failure;
        throw rateLimit;
      }
      if (failure) throw failure;
    }
    if (!github && response.status === 203)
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
    ...(github && {
      reviewThreads: (number: number, after?: string) => {
        const [owner, name] = repo.label.split("/");
        return readResponse(new URL("/graphql", api), {
          method: "POST",
          body: JSON.stringify({
            query: threadQuery,
            variables: { owner, name, number, after },
          }),
        });
      },
    }),
    get,
    request,
    pullsUrl,
  };
}
