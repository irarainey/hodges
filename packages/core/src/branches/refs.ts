import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { BranchPage } from "../contracts/branches";
import { isRecord } from "../pulls/context";
import { hasNextPage } from "../pulls/pagination";
import { parseRepository, type RepositoryGrant } from "../repository/address";
import { RepositoryAccessError, RepositoryError } from "../repository/errors";
import { gitObjectIdFor } from "../repository/object-id";
import { repositoryReader } from "../repository/reader";
import { mayRestoreBranchCard } from "./card-index";
import { branchErrors, invalid } from "./errors";
import { branchName, isBranchName } from "./name";

function azureName(ref: unknown) {
  return typeof ref === "string" && ref.startsWith("refs/heads/")
    ? ref.slice("refs/heads/".length)
    : invalid();
}

export function branchReader(
  grant: RepositoryGrant,
  credentials: Credentials,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const repo = parseRepository(grant.url);
  const reader = repositoryReader(grant, credentials, signal);
  const { provider } = repo;
  async function get(suffix: string, params?: Record<string, string>) {
    const url = new URL(repo.endpoint + suffix);
    if (provider === "azure") url.searchParams.set("api-version", "7.1");
    for (const [k, v] of Object.entries(params ?? {}))
      url.searchParams.set(k, v);
    try {
      const result = await reader.get(url);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (
        provider === "github" &&
        error instanceof RepositoryAccessError &&
        error.status === 403
      )
        throw new RepositoryAccessError(branchErrors.forbidden, 403, {
          cause: error,
        });
      if (
        provider === "github" &&
        error instanceof RepositoryError &&
        error.status === 404
      )
        throw new RepositoryError(branchErrors.access, error.status, {
          cause: error,
        });
      throw error;
    }
  }
  async function defaultName() {
    const { data } = await get("");
    if (!isRecord(data)) return invalid();
    if (provider === "azure") return branchName(azureName(data.defaultBranch));
    const path =
      provider === "github" ? data.full_name : data.path_with_namespace;
    if (typeof path !== "string" || path.toLowerCase() !== repo.label)
      return invalid();
    return branchName(data.default_branch);
  }
  async function tip(name: string) {
    let sha: unknown;
    if (provider === "azure") {
      const { data } = await get("/refs", {
        filter: `heads/${name}`,
        $top: "1",
      });
      const ref = isRecord(data) && Array.isArray(data.value) && data.value[0];
      if (!isRecord(ref) || ref.name !== `refs/heads/${name}`) return invalid();
      sha = ref.objectId;
    } else if (provider === "gitlab") {
      const { data } = await get(
        `/repository/branches/${encodeURIComponent(name)}`,
      );
      if (!isRecord(data) || data.name !== name || !isRecord(data.commit))
        return invalid();
      sha = data.commit.id;
    } else {
      const { data } = await get(
        `/git/ref/heads/${name.split("/").map(encodeURIComponent).join("/")}`,
      );
      if (
        !isRecord(data) ||
        data.ref !== `refs/heads/${name}` ||
        !isRecord(data.object) ||
        data.object.type !== "commit"
      )
        return invalid();
      sha = data.object.sha;
    }
    return gitObjectIdFor(provider)(sha) ? sha.toLowerCase() : invalid();
  }
  return {
    get,
    defaultName,
    tip,
    provider,
    root: new URL(`${repo.endpoint}/`),
    request: reader.request,
    readUrl: reader.get,
    signal,
  };
}

export type BranchReader = ReturnType<typeof branchReader>;
export type BranchTarget = () => string | undefined;

export function comparisonTarget(reader: BranchReader, saved?: string) {
  return saved === undefined ? reader.defaultName() : branchName(saved);
}

export function requireSourceBranch(branch: string, target?: string) {
  if (branch === target)
    throw new RepositoryError(
      "Choose a branch other than the repository's configured default branch.",
    );
}

export async function getBranchTarget(
  grant: RepositoryGrant,
  credentials: Credentials,
  signal: AbortSignal,
  target?: BranchTarget,
) {
  const reader = branchReader(grant, credentials, signal);
  const name = await comparisonTarget(reader, target?.());
  return { name, head: await reader.tip(name) };
}

export async function getBranchHead(
  grant: RepositoryGrant,
  credentials: Credentials,
  requested: unknown,
  signal: AbortSignal,
  target?: BranchTarget,
  store?: CacheScope,
) {
  const name = branchName(requested);
  requireSourceBranch(name, target?.());
  const head = await branchReader(grant, credentials, signal).tip(name);
  signal.throwIfAborted();
  return { head, mayRestore: mayRestoreBranchCard(store, grant.url, name) };
}

export async function listBranches(
  grant: RepositoryGrant,
  credentials: Credentials,
  page: unknown,
  signal: AbortSignal,
  target?: BranchTarget,
): Promise<BranchPage> {
  const reader = branchReader(grant, credentials, signal);
  const azure = reader.provider === "azure";
  if (
    azure
      ? page !== 1 && !validCursor(page)
      : typeof page !== "number" || !Number.isSafeInteger(page) || page < 1
  )
    throw new RepositoryError("Invalid branch list page.");
  const gitlab = reader.provider === "gitlab";
  const [defaultBranch, { data, headers }] = await Promise.all([
    comparisonTarget(reader, target?.()),
    azure
      ? reader.get("/refs", {
          filter: "heads/",
          $top: "100",
          ...(typeof page === "string" && { continuationToken: page }),
        })
      : reader.get(gitlab ? "/repository/branches" : "/branches", {
          per_page: "100",
          page: String(page),
        }),
  ]);
  const rows = azure && isRecord(data) ? data.value : data;
  if (!Array.isArray(rows) || rows.length > 100) return invalid();
  const names = rows.flatMap((row) => {
    if (!isRecord(row) || typeof row.name !== "string") return invalid();
    const name = azure ? azureName(row.name) : row.name;
    return name !== defaultBranch && isBranchName(name) ? [name] : [];
  });
  const cursor = azure && headers.get("x-ms-continuationtoken");
  if (cursor && (!validCursor(cursor) || cursor === page)) return invalid();
  return {
    defaultBranch,
    branches: names,
    more: azure ? !!cursor : hasNextPage(headers, gitlab),
    ...(cursor && { cursor }),
  };
}

function validCursor(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 2048 &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}
