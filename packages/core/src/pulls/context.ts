import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { SourceReadObserver } from "../observability/source-read-metrics";
import {
  type RepositoryGrant,
  validatePullNumber,
} from "../repository/address";
import { validatedRead } from "../repository/conditional-read";
import { PullDetailError, type PullDetailField } from "../repository/errors";
import { immutableReads } from "../repository/immutable-reads";
import { repositoryReader } from "../repository/reader";
import { displayMetadata } from "./snapshots/display-metadata";

export interface CommitSummary {
  id: string;
  message: string;
  committedAt?: number;
  soleParent?: string;
}

export interface FileSummary {
  path: string;
  status: string;
  previousPath?: string;
  lastCommit?: string;
}

export function sameListedFile(a: FileSummary, b: FileSummary) {
  return (
    a.path === b.path &&
    a.status === b.status &&
    a.previousPath === b.previousPath
  );
}

export interface DetailList<T> {
  items: T[];
  truncated: boolean;
}

export interface PullDescription {
  title: string;
  description: string;
}

export interface PullDetails extends PullDescription {
  headCommit?: string;
  commitFileCounts?: Record<string, number>;
  queueStamp?: string;
  revision?: string;
  commits: DetailList<CommitSummary>;
  files: DetailList<FileSummary>;
}

export function invalid(field?: PullDetailField): never {
  throw new PullDetailError(field);
}

function wrongType(
  value: unknown,
  field: PullDetailField,
  expected: "object" | "list" | "string",
): never {
  const type = typeof value;
  const received =
    value === undefined
      ? "missing"
      : value === null
        ? "null"
        : Array.isArray(value)
          ? "list"
          : type === "object" ||
              type === "string" ||
              type === "number" ||
              type === "boolean"
            ? type
            : "other";
  throw new PullDetailError(field, expected, received);
}

export function object(
  value: unknown,
  field: PullDetailField = "record",
): Record<string, unknown> {
  return isRecord(value) ? value : wrongType(value, field, "object");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function list(
  value: unknown,
  field: PullDetailField = "list",
): unknown[] {
  return Array.isArray(value) ? value : wrongType(value, field, "list");
}

export function text(value: unknown, field: PullDetailField = "text"): string {
  return typeof value === "string" ? value : wrongType(value, field, "string");
}

export async function pullContext(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  onRead?: SourceReadObserver,
  displayCache?: CacheScope,
) {
  validatePullNumber(number);
  lifetime?.throwIfAborted();
  const reader = repositoryReader(grant, credentials, lifetime, onRead);
  const root = await reader.pullsUrl();
  const { endpoint, ...resources } = pullResources(reader, root, number);
  const { github, gitlab } = resources;
  function checked(data: unknown) {
    const pr = object(data, "pull");
    if ((github ? pr.number : gitlab ? pr.iid : pr.pullRequestId) !== number)
      return invalid("pull.number");
    if (
      !github &&
      !gitlab &&
      text(
        object(pr.repository, "pull.repository").id,
        "pull.repository",
      ).toLowerCase() !== root.pathname.split("/").at(-2)?.toLowerCase()
    )
      return invalid("pull.repository");
    return pr;
  }
  async function readMetadata() {
    if (!displayCache) return checked((await resources.read("")).data);
    const { value } = await validatedRead(
      reader,
      endpoint(""),
      (data) => displayMetadata(checked(data), github, gitlab),
      lifetime,
      {
        scope: displayCache,
        repository: grant.url,
        kind: "pr-display-metadata",
        key: String(number),
      },
    );
    return checked(value);
  }
  const pr = await readMetadata();
  lifetime?.throwIfAborted();
  return {
    ...resources,
    pr,
    ...(displayCache && { readMetadata }),
    ...(displayCache && {
      immutable: immutableReads(
        displayCache,
        grant.url,
        root,
        reader,
        lifetime,
      ),
    }),
  };
}

export function pullResources(
  {
    github,
    gitlab,
    get,
    request,
    reviewThreads,
  }: ReturnType<typeof repositoryReader>,
  root: URL,
  number: number,
) {
  function endpoint(path: string, params: Record<string, string> = {}) {
    const url = new URL(`${root.href}/${number}${path}`);
    if (!github && !gitlab) url.searchParams.set("api-version", "7.1");
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    return url;
  }
  const read = (path: string, params?: Record<string, string>) =>
    get(endpoint(path, params));
  return {
    github,
    ...(gitlab && { gitlab }),
    ...(reviewThreads && {
      reviewThreads: (after?: string) => reviewThreads(number, after),
    }),
    root,
    read,
    endpoint,
    get,
    request,
  };
}

export type PullContext = Awaited<ReturnType<typeof pullContext>>;
