import type { Credentials } from "../contracts/account";
import { recordReviewMetric } from "../observability/review-metrics";
import {
  type RepositoryGrant,
  validatePullNumber,
} from "../repository/address";
import { PullDetailError, type PullDetailField } from "../repository/errors";
import { repositoryReader } from "../repository/reader";

export interface CommitSummary {
  id: string;
  message: string;
  committedAt?: number;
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
  onRead = () => recordReviewMetric("sourceReads"),
) {
  validatePullNumber(number);
  lifetime?.throwIfAborted();
  const { github, gitlab, get, request, pullsUrl } = repositoryReader(
    grant,
    credentials,
    lifetime,
    onRead,
  );
  const root = await pullsUrl();
  const base = `${root.href}/${number}`;
  function read(path: string, params: Record<string, string> = {}) {
    const url = new URL(base + path);
    if (!github && !gitlab) url.searchParams.set("api-version", "7.1");
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    return get(url);
  }
  const pr = object((await read("")).data, "pull");
  lifetime?.throwIfAborted();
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
  return { github, ...(gitlab && { gitlab }), pr, root, read, get, request };
}

export type PullContext = Awaited<ReturnType<typeof pullContext>>;
