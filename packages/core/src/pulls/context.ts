import type { Credentials } from "../contracts/account";
import { recordReviewMetric } from "../observability/review-metrics";
import {
  type RepositoryGrant,
  validatePullNumber,
} from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { repositoryReader } from "../repository/reader";

export interface CommitSummary {
  id: string;
  message: string;
}

export interface FileSummary {
  path: string;
  status: string;
  previousPath?: string;
}

export interface DetailList<T> {
  items: T[];
  truncated: boolean;
}

export interface PullDetails {
  headCommit?: string;
  queueStamp?: string;
  revision?: string;
  title: string;
  description: string;
  commits: DetailList<CommitSummary>;
  files: DetailList<FileSummary>;
}

export function invalid(): never {
  throw new RepositoryError(
    "The provider returned unexpected pull request details.",
  );
}

export function object(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : invalid();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : invalid();
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}

export async function pullContext(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime?: AbortSignal,
  onRead = () => recordReviewMetric("sourceReads"),
) {
  validatePullNumber(number);
  lifetime?.throwIfAborted();
  const { github, get, request, pullsUrl } = repositoryReader(
    grant,
    credentials,
    lifetime,
    onRead,
  );
  const root = await pullsUrl();
  const base = `${root.href}/${number}`;
  function read(path: string, params: Record<string, string> = {}) {
    const url = new URL(base + path);
    if (!github) url.searchParams.set("api-version", "7.1");
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    return get(url);
  }
  const pr = object((await read("")).data);
  lifetime?.throwIfAborted();
  if ((github ? pr.number : pr.pullRequestId) !== number) return invalid();
  if (
    !github &&
    text(object(pr.repository).id).toLowerCase() !==
      root.pathname.split("/").at(-2)?.toLowerCase()
  )
    return invalid();
  return { github, pr, root, read, get, request };
}

export type PullContext = Awaited<ReturnType<typeof pullContext>>;
