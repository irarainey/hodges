import {
  type Credentials,
  type DescriptionVerdict,
  defaultReviewLength,
  isDescriptionVerdict,
  type PullReport,
  type ReviewLength,
  reviewLengths,
} from "./contracts";
import { sourceDiffLines } from "./diff-lines";
import type { FilePatch } from "./file-change";
import { explainGitHub404 } from "./github-access";
import {
  GitHubLoginError,
  GitHubReconnectError,
  githubRequest,
} from "./github-login";
import { queueRiskQualifier } from "./risk";

export class RepositoryError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
export class RepositoryAccessError extends RepositoryError {}
export class StaleFileDiffError extends RepositoryError {
  constructor(
    message = "The file diff has changed. Refresh the PR details before reviewing it.",
  ) {
    super(message);
  }
}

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

export const maxReviewModels = 3;
export const maxReviewRetries = 3;
export const assessmentTimeoutMs = 180_000;
export const panelAssessmentTimeoutMs = 240_000;
export const chatAttemptTimeoutMs = 120_000;
// Allow for repository reads, slot admission and backoff as well as model time.
export const chatRequestTimeoutMs =
  (1 + maxReviewRetries) * chatAttemptTimeoutMs + 30_000;

// Commas cannot occur in a model ID. Single-model preference, API and cache
// keys therefore stay unchanged, while a panel keeps its lead model and order.
export function reviewModelProfile(ids: readonly string[]): string | undefined {
  if (ids.length === 1 && ids[0] === "") return undefined;
  if (!ids.length || ids.length > maxReviewModels || ids.some((id) => !id))
    throw new RepositoryError("Choose one to three models for Rubberduck.");
  if (new Set(ids).size !== ids.length)
    throw new RepositoryError("Choose each model only once.");
  ids.forEach(validateReviewModel);
  return ids.join(",");
}

export function validateReviewModelProfile(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "string" ||
    !value ||
    value.length > maxReviewModels * 201 - 1
  )
    throw new RepositoryError("Invalid review model selection.");
  return reviewModelProfile(value.split(","));
}

export function reviewRequestTimeout(
  profile: string | undefined,
  file: boolean,
) {
  const count = profile?.split(",").length ?? 1;
  if (!file) return (count === 1 ? 30 : 60) * 60_000;
  // With one available slot the reviewers and reconciliation run serially.
  // A serious finding also needs a single-model validation pass.
  const attempts = maxReviewRetries + 1;
  return (
    (count === 1
      ? 2 * attempts * assessmentTimeoutMs
      : (count + 2) * attempts * panelAssessmentTimeoutMs) + 30_000
  );
}

export type RepositoryInput =
  | { url: string; auth: "github" }
  | { url: string; auth: "token"; token: string };
export type RepositoryGrant = RepositoryInput;
export interface PullFeedback {
  approvedByMe?: boolean;
  approvalCount?: number;
  hasComments?: boolean | null;
  commentCount?: number;
}
export type QueueDescriptionStatus =
  | DescriptionVerdict
  | "Out of date"
  | "Timed out"
  | "Unavailable"
  | "Not checked";
export function isQueueDescriptionStatus(
  value: unknown,
): value is QueueDescriptionStatus {
  return (
    isDescriptionVerdict(value) ||
    value === "Out of date" ||
    value === "Timed out" ||
    value === "Unavailable" ||
    value === "Not checked"
  );
}
export interface PullVersions {
  version?: string;
  descriptionVersion?: string;
}
export interface PullSummary extends PullFeedback, PullVersions {
  number: number;
  title: string;
  author: string;
  source: string;
  target: string;
  draft?: true;
  hasConflicts?: boolean;
  comparison?:
    | { ahead: number; behind: number; unavailable?: never }
    | { ahead?: number; behind?: number; unavailable: string };
  headCommit?: string;
  reviewLevel?: PullReport["level"];
  reviewQualifier?: string;
  descriptionStatus?: QueueDescriptionStatus;
  partiallyReviewed?: true;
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

export function commitUrl(repository: string, hash: string) {
  if (!/^[a-f0-9]{40}$/i.test(hash)) return;
  return `${parseRepository(repository).url}/commit/${hash}`;
}

export function parsePullRequestUrl(url: string) {
  const match = /^(https:\/\/.+)\/(?:pull|pullrequest)\/([1-9]\d*)$/.exec(url);
  if (!match) return;
  try {
    const number = Number(match[2]);
    if (pullRequestUrl(match[1], number) === url)
      return { repository: match[1], number };
  } catch (error) {
    if (!(error instanceof RepositoryError)) throw error;
  }
}

export interface DiffLineRange {
  side: "before" | "after";
  start: number;
  end: number;
}

function validateDiffRange({ start, end }: DiffLineRange) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    end < start ||
    end === Number.MAX_SAFE_INTEGER
  )
    throw new RepositoryError("Invalid PR comment location.");
}

function azureLineParams(patch: string, range: DiffLineRange) {
  const endRow = Array.from(sourceDiffLines(patch)).find(
    ([, line]) => line[range.side] === range.end,
  );
  if (!endRow)
    throw new RepositoryError("Selected lines are not in this file diff.");
  // Azure takes inclusive line numbers and an exclusive UTF-16 end column.
  // The diff prefix contributes the extra column; CR from CRLF does not.
  const endColumn = patch.split("\n")[endRow[0]].replace(/\r$/, "").length;
  return {
    line: String(range.start),
    lineEnd: String(range.end),
    lineStartColumn: "1",
    lineEndColumn: String(Math.max(1, endColumn)),
    lineStyle: "plain",
  };
}

export function azureFileSelectionUrl(
  pull: string,
  file: Pick<FilePatch, "path" | "previousPath" | "commits" | "patch">,
  range: DiffLineRange,
  lineAnchorOnly = false,
) {
  const commit = file.commits?.[range.side];
  if (!commit || !/^[a-f0-9]{40}$/i.test(commit)) return;
  const parsed = parsePullRequestUrl(pull);
  if (!parsed?.repository.startsWith("https://dev.azure.com/")) return;
  validateDiffRange(range);
  const path = (range.side === "before" && file.previousPath) || file.path;
  const params = new URLSearchParams({
    _a: "contents",
    path: path.startsWith("/") ? path : `/${path}`,
    version: `GC${commit}`,
    ...(lineAnchorOnly
      ? {
          line: String(range.start),
          lineEnd: String(range.start),
          lineStartColumn: "1",
          lineEndColumn: "1",
          lineStyle: "plain",
        }
      : azureLineParams(file.patch, range)),
  });
  return `${parsed.repository}?${params}`;
}

// The provider handles authentication and posting. Only navigate to the diff.
export async function preparePullDiffLink(
  pull: string,
  { path, patch }: Pick<FilePatch, "path" | "patch">,
) {
  const parsed = parsePullRequestUrl(pull);
  if (!parsed || !path)
    throw new RepositoryError("Invalid PR comment location.");
  let githubAnchor: string | undefined;
  if (parseRepository(parsed.repository).provider === "github") {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(path),
    );
    const hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    githubAnchor = `${pull}/files#diff-${hash}`;
  }
  return (range: DiffLineRange) => {
    validateDiffRange(range);
    if (githubAnchor) {
      const side = range.side === "before" ? "L" : "R";
      return `${githubAnchor}${side}${range.start}${range.start === range.end ? "" : `-${side}${range.end}`}`;
    }
    const params = new URLSearchParams({
      _a: "files",
      path: path.startsWith("/") ? path : `/${path}`,
      ...(range.side === "after" && azureLineParams(patch, range)),
    });
    return `${pull}?${params}`;
  };
}

// Only open canonical repository, PR, diff and commit pages outside the desktop app.
export function isRepositoryPageUrl(url: string) {
  if (parsePullRequestUrl(url)) return true;
  const githubDiff =
    /^(https:\/\/github\.com\/[^?#]+)\/files#diff-[a-f0-9]{64}([LR])[1-9]\d*(?:-\2[1-9]\d*)?$/.exec(
      url,
    );
  if (githubDiff) return !!parsePullRequestUrl(githubDiff[1]);
  const azureDiff =
    /^(https:\/\/dev\.azure\.com\/[^?#]+)\?_a=files&path=%2F(?:%[0-9A-F]{2}|[\w.*+-])+(?:&line=[1-9]\d*&lineEnd=[1-9]\d*&lineStartColumn=1&lineEndColumn=[1-9]\d*&lineStyle=plain)?$/.exec(
      url,
    );
  if (azureDiff) return !!parsePullRequestUrl(azureDiff[1]);
  const azureContents =
    /^(https:\/\/dev\.azure\.com\/[^?#]+)\?_a=contents&path=%2F(?:%[0-9A-F]{2}|[\w.*+-])+&version=GC[\da-fA-F]{40}&line=[1-9]\d*&lineEnd=[1-9]\d*&lineStartColumn=1&lineEndColumn=[1-9]\d*&lineStyle=plain$/.exec(
      url,
    );
  const match = /^(https:\/\/[^/]+\/.+)\/commit\/([a-fA-F0-9]{40})$/.exec(url);
  try {
    if (azureContents)
      return parseRepository(azureContents[1]).url === azureContents[1];
    return match
      ? commitUrl(match[1], match[2]) === url
      : parseRepository(url).url === url;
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
  if (url.hostname === "github.com" && !url.username && parts.length === 2) {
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
    // Azure's HTTPS clone URL repeats the organisation before the host.
    if (url.username && url.username.toLowerCase() !== org.toLowerCase())
      throw invalid();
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
        ? "GitHub no longer accepts this sign-in (HTTP 401). Sign in again using Reconnect GitHub in Preferences → Account connection, or use a separate repository token."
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
    throw new RepositoryAccessError(`${reason} ${remedy}`, status);
  }
}

function field(obj: unknown, key: string): unknown {
  return obj && typeof obj === "object" ? Reflect.get(obj, key) : undefined;
}

const azureListDescriptionLimit = 400;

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
    typeof body === "string"
      ? github
        ? body
        : body.slice(0, azureListDescriptionLimit)
      : "",
  ]);
}

// The stamp contains PR text. Only return an opaque comparison key to the queue.
export async function queueVersion(stamp: string | undefined) {
  if (stamp === undefined) return;
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stamp)),
      ),
    ),
  );
}

// Only a detail read can certify an Azure description at or beyond the list limit.
export function azureDescriptionVersion(description: unknown) {
  if (
    typeof description === "string" &&
    description.length >= azureListDescriptionLimit
  )
    return queueVersion(description);
}

export type QueueRating = (
  number: number,
  stamp?: string,
) => PullReport | "partial" | undefined;

export function queueReview(
  report: ReturnType<QueueRating>,
): Pick<
  PullSummary,
  "reviewLevel" | "reviewQualifier" | "descriptionStatus" | "partiallyReviewed"
> {
  if (report === "partial") return { partiallyReviewed: true as const };
  if (!report) return {};
  return {
    reviewLevel: report.level,
    descriptionStatus: report.previous
      ? "Out of date"
      : report.descriptionCheck
        ? (report.descriptionCheck.verdict ??
          (report.descriptionCheck.timedOut ? "Timed out" : "Unavailable"))
        : "Not checked",
    reviewQualifier: report.previous
      ? "Previous review"
      : queueRiskQualifier(report),
  };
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

function mergeConflicts(row: unknown, github: boolean): boolean | undefined {
  if (github) {
    const mergeable = field(row, "mergeable");
    if (typeof mergeable === "boolean") return !mergeable;
    if (field(row, "mergeable_state") === "dirty") return true;
  } else {
    const status = field(row, "mergeStatus");
    if (status === "conflicts") return true;
    if (status === "succeeded") return false;
  }
}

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
  const hasConflicts = mergeConflicts(row, github);
  return {
    number,
    title,
    author: typeof author === "string" ? author : "Unknown author",
    source: source.replace(/^refs\/heads\//, ""),
    target: target.replace(/^refs\/heads\//, ""),
    ...(field(row, github ? "draft" : "isDraft") === true && { draft: true }),
    ...(hasConflicts !== undefined && { hasConflicts }),
    ...(typeof head === "string" && head && { headCommit: head }),
    ...(stamp && { version: await queueVersion(stamp) }),
    ...queueReview(report),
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
  async function request(
    endpoint: URL,
    ifNoneMatch?: string,
    accept?: "application/vnd.github.raw+json" | "application/octet-stream",
  ) {
    if (ifNoneMatch !== undefined && !isEntityTag(ifNoneMatch))
      throw new RepositoryError("Invalid provider cache validator.");
    const timeout = AbortSignal.timeout(15000);
    const init = {
      method: "GET",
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
        onRequest?.();
        return fetch(endpoint, init);
      };
      response =
        github && grant.auth === "github" && credentials.mode === "github"
          ? await githubRequest(credentials, (current) => {
              init.headers.Authorization = `Bearer ${current}`;
              return send();
            })
          : await send();
    } catch (error) {
      if (error instanceof GitHubReconnectError)
        throw new RepositoryAccessError(error.message);
      if (error instanceof GitHubLoginError)
        throw new RepositoryError(error.message);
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
    else if ([401, 403, 404, 203].includes(response.status))
      throw new RepositoryAccessError(
        "Cannot read this repository. Check its URL and read permission, or reconnect with a read-only token.",
        response.status,
      );
    if (ifNoneMatch && response.status === 304) return response;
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
