import {
  type Credentials,
  defaultReviewLength,
  type PullReport,
  type ReviewLength,
  reviewLengths,
} from "./contracts";
import { explainGitHub404 } from "./github-access";
import { riskQualifier } from "./risk";

export class RepositoryError extends Error {}
export class RepositoryAccessError extends RepositoryError {}

export function validateReviewLength(value: unknown): ReviewLength {
  if (value === undefined) return defaultReviewLength;
  const length = reviewLengths.find((option) => option === value);
  if (!length)
    throw new RepositoryError("Choose a short, medium or long review.");
  return length;
}

export function validateReviewModel(model: unknown): string | undefined {
  if (model === undefined) return undefined;
  if (
    typeof model !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/.test(model)
  )
    throw new RepositoryError(
      "Enter a valid model or deployment ID (up to 200 characters, without spaces).",
    );
  return model;
}

export type RepositoryInput =
  | { url: string; auth: "github" }
  | { url: string; auth: "token"; token: string };
export type RepositoryGrant = RepositoryInput;
export interface PullSummary {
  number: number;
  title: string;
  author: string;
  source: string;
  target: string;
  headCommit?: string;
  version?: string;
  reviewLevel?: PullReport["level"];
  reviewQualifier?: string;
}
export const pullPageSize = 30;
export interface PullPage {
  items: PullSummary[];
  more: boolean;
}

export function validatePullNumber(number: unknown) {
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1)
    throw new RepositoryError("Invalid pull request number.");
  return number;
}

export function pullRequestUrl(repository: string, number: number) {
  validatePullNumber(number);
  const repo = parseRepository(repository);
  return `${repo.url}/${repo.provider === "github" ? "pull" : "pullrequest"}/${number}`;
}

// Only open canonical provider PR pages, never a URL from a provider response.
export function isPullRequestUrl(url: string) {
  const match = /^(https:\/\/.+)\/(?:pull|pullrequest)\/([1-9]\d*)$/.exec(url);
  if (!match) return false;
  try {
    return pullRequestUrl(match[1], Number(match[2])) === url;
  } catch (error) {
    if (error instanceof RepositoryError) return false;
    throw error;
  }
}

export function parseRepository(input: unknown) {
  const invalid = () =>
    new RepositoryError(
      "Enter an HTTPS GitHub or Azure DevOps repository URL without credentials, a query or a fragment.",
    );
  if (typeof input !== "string" || input.length > 1500) throw invalid();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw invalid();
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw invalid();
  const parts = url.pathname
    .replace(/^\/|\/$/g, "")
    .split("/")
    .map((part) => {
      let name: string;
      try {
        name = decodeURIComponent(part);
      } catch {
        throw invalid();
      }
      if (
        !/^[\p{L}\p{N}_. ()&'-]+$/u.test(name) ||
        name === "." ||
        name === ".." ||
        name !== name.trim()
      )
        throw invalid();
      return name;
    });
  if (url.hostname === "github.com" && parts.length === 2) {
    const [owner, repo] = parts.map((s) => s.toLowerCase());
    const name = repo.replace(/\.git$/, "");
    if (
      !/^[a-z0-9-]+$/.test(owner) ||
      !/^[a-z0-9_.-]+$/.test(name) ||
      name === "." ||
      name === ".."
    )
      throw invalid();
    return {
      provider: "github" as const,
      label: `${owner}/${name}`,
      url: `https://github.com/${owner}/${name}`,
      endpoint: `https://api.github.com/repos/${owner}/${name}`,
    };
  }
  if (
    url.hostname === "dev.azure.com" &&
    parts.length === 4 &&
    parts[2] === "_git"
  ) {
    const [org, project, , repo] = parts.map(encodeURIComponent);
    const base = `https://dev.azure.com/${org}/${project}`;
    return {
      provider: "azure" as const,
      label: `${parts[0]}/${parts[1]}/${parts[3]}`,
      url: `${base}/_git/${repo}`,
      endpoint: `${base}/_apis/git/repositories/${repo}`,
    };
  }
  throw invalid();
}

export function validateGrant(input: unknown): RepositoryGrant {
  if (
    !input ||
    typeof input !== "object" ||
    !("url" in input) ||
    !("auth" in input)
  )
    throw new RepositoryError("Invalid repository settings.");
  const repo = parseRepository(input.url);
  if (input.auth === "github" && repo.provider === "github")
    return { url: repo.url, auth: "github" };
  if (
    input.auth === "token" &&
    "token" in input &&
    typeof input.token === "string" &&
    /^[\x21-\x7e]{1,8192}$/.test(input.token)
  ) {
    return { url: repo.url, auth: "token", token: input.token };
  }
  throw new RepositoryError("Enter a read-only token for this repository.");
}

export function validatePage(input: unknown) {
  if (
    typeof input !== "number" ||
    !Number.isSafeInteger(input) ||
    input < 1 ||
    input > 10000
  )
    throw new RepositoryError("Invalid pull request page.");
  return input;
}

function checkGitHubAccess(response: Response, auth: RepositoryGrant["auth"]) {
  const { status, headers } = response;
  if (
    status === 429 ||
    (status === 403 &&
      (headers.get("x-ratelimit-remaining") === "0" ||
        headers.has("retry-after")))
  ) {
    throw new RepositoryError(
      `GitHub is rate-limiting requests (HTTP ${status}). Wait before retrying.`,
    );
  }
  if (status === 401) {
    throw new RepositoryAccessError(
      auth === "github"
        ? "GitHub no longer accepts this sign-in (HTTP 401). Sign in again in Preferences → Account connection, or use a separate repository token."
        : "GitHub rejected the repository token (HTTP 401). Check whether it was copied correctly, expired or revoked.",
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
    throw new RepositoryAccessError(`${reason} ${remedy}`);
  }
}

function field(obj: unknown, key: string): unknown {
  return obj && typeof obj === "object" ? Reflect.get(obj, key) : undefined;
}

// Use metadata available on both list and detail responses. Azure truncates
// descriptions in the list; opening the PR still checks the full review evidence.
export function queueStamp(row: unknown, github: boolean): string | undefined {
  const commit = (key: string) =>
    field(field(row, key), github ? "sha" : "commitId");
  const head = commit(github ? "head" : "lastMergeSourceCommit");
  if (typeof head !== "string" || !head) return;
  const body = field(row, github ? "body" : "description");
  return JSON.stringify([
    head,
    commit(github ? "base" : "lastMergeTargetCommit"),
    github ? field(field(row, "base"), "ref") : field(row, "targetRefName"),
    field(row, "title"),
    typeof body === "string" ? body.slice(0, github ? 3200 : 400) : "",
  ]);
}

export type QueueRating = (
  number: number,
  stamp?: string,
) => PullReport | undefined;

export async function queueItem(
  row: unknown,
  github: boolean,
  rating?: QueueRating,
): Promise<PullSummary> {
  const malformed = () =>
    new RepositoryError(
      "The provider returned an unexpected pull request response.",
    );
  if (!row || typeof row !== "object") throw malformed();
  const number = field(row, github ? "number" : "pullRequestId");
  const title = field(row, "title");
  const author = github
    ? field(field(row, "user"), "login")
    : field(field(row, "createdBy"), "displayName");
  const source = github
    ? field(field(row, "head"), "ref")
    : field(row, "sourceRefName");
  const target = github
    ? field(field(row, "base"), "ref")
    : field(row, "targetRefName");
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    typeof title !== "string" ||
    typeof source !== "string" ||
    typeof target !== "string"
  )
    throw malformed();
  const head = field(
    field(row, github ? "head" : "lastMergeSourceCommit"),
    github ? "sha" : "commitId",
  );
  const stamp = queueStamp(row, github);
  const report = rating?.(number, stamp);
  // The stamp contains PR text. Send a compact comparison key, not the description.
  const version =
    stamp &&
    btoa(
      String.fromCharCode(
        ...new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(stamp),
          ),
        ),
      ),
    );
  return {
    number,
    title,
    author: typeof author === "string" ? author : "Unknown author",
    source: source.replace(/^refs\/heads\//, ""),
    target: target.replace(/^refs\/heads\//, ""),
    ...(typeof head === "string" && head && { headCommit: head }),
    ...(version && { version }),
    ...(report && {
      reviewLevel: report.level,
      reviewQualifier: riskQualifier(report),
    }),
  };
}

export function repositoryReader(
  grant: RepositoryGrant,
  credentials: Credentials,
  lifetime?: AbortSignal,
  onRequest?: () => void,
) {
  const repo = parseRepository(grant.url);
  const github = repo.provider === "github";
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
  const headers = {
    Accept: "application/json",
    Authorization: github ? `Bearer ${token}` : `Basic ${btoa(`:${token}`)}`,
    "User-Agent": "Hodges",
  };
  async function request(endpoint: URL) {
    onRequest?.();
    const timeout = AbortSignal.timeout(15000);
    const init = {
      method: "GET",
      redirect: "error",
      headers,
      signal: lifetime ? AbortSignal.any([lifetime, timeout]) : timeout,
    } satisfies RequestInit;
    let response: Response;
    try {
      response = await fetch(endpoint, init);
    } catch {
      throw new RepositoryError(
        "Could not reach the repository provider. Check the connection and try again.",
      );
    }
    if (
      github &&
      response.status === 404 &&
      endpoint.pathname !== `${new URL(repo.endpoint).pathname}/pulls`
    )
      throw new RepositoryError(
        "GitHub could not find this pull request or its details.",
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
    else if ([401, 403, 404, 203].includes(response.status))
      throw new RepositoryAccessError(
        "Cannot read this repository. Check its URL and read permission, or reconnect with a read-only token.",
      );
    if (!response.ok)
      throw new RepositoryError(
        `Repository provider returned HTTP ${response.status}. Try again later.`,
      );
    return response;
  }
  async function get(endpoint: URL) {
    const response = await request(endpoint);
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new RepositoryError(
        "Expected repository data. Check the token and repository address.",
      );
    }
    return { data, headers: response.headers };
  }
  async function pullsUrl() {
    if (github) return new URL(`${repo.endpoint}/pulls`);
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
  return { github, get, request, pullsUrl };
}

export async function readPullPage(
  grant: RepositoryGrant,
  credentials: Credentials,
  page: number,
  lifetime?: AbortSignal,
  rating?: QueueRating,
): Promise<PullPage> {
  validatePage(page);
  const { github, get, pullsUrl } = repositoryReader(
    grant,
    credentials,
    lifetime,
  );
  const size = pullPageSize;
  const endpoint = await pullsUrl();
  if (github) {
    endpoint.search = new URLSearchParams({
      state: "open",
      per_page: String(size),
      page: String(page),
    }).toString();
  } else {
    endpoint.search = new URLSearchParams({
      "api-version": "7.1",
      "searchCriteria.status": "active",
      $skip: String((page - 1) * size),
      $top: String(size + 1),
    }).toString();
  }
  const { data, headers: responseHeaders } = await get(endpoint);
  const rows = github
    ? data
    : data && typeof data === "object" && "value" in data
      ? data.value
      : null;
  if (!Array.isArray(rows))
    throw new RepositoryError(
      "The provider did not return a pull request list.",
    );
  return {
    items: await Promise.all(
      rows.slice(0, size).map((row) => queueItem(row, github, rating)),
    ),
    more: github
      ? (responseHeaders.get("link") ?? "").includes('rel="next"')
      : rows.length > size,
  };
}
