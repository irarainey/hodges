import { createHash } from "node:crypto";
import type { Credentials } from "../contracts/account";
import type {
  BranchComparison,
  BranchFile,
  BranchPage,
} from "../contracts/branches";
import { boundedPatch, displayPatchChars } from "../diff/preview";
import { commitTime } from "../pulls/commit-time";
import { isRecord } from "../pulls/context";
import { githubFile, hasDuplicatePaths } from "../pulls/github-files";
import { hasNextPage } from "../pulls/pagination";
import { maxSnapshotChars } from "../pulls/snapshots/pull";
import { parseRepository, type RepositoryGrant } from "../repository/address";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import { repositoryReader } from "../repository/reader";
import { branchErrors } from "./errors";
import { branchName } from "./name";

function invalid(): never {
  throw new RepositoryError(branchErrors.invalidComparison);
}

function branchReader(
  grant: RepositoryGrant,
  credentials: Credentials,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const repo = parseRepository(grant.url);
  if (repo.provider !== "github")
    throw new RepositoryError(
      "Branch reviews are available for GitHub repositories.",
    );
  const reader = repositoryReader(grant, credentials, signal);
  async function get(suffix: string) {
    try {
      const result = await reader.get(new URL(repo.endpoint + suffix));
      signal.throwIfAborted();
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof RepositoryError &&
        (error.status === 403 || error.status === 404)
      )
        throw new RepositoryError(branchErrors.access, error.status, {
          cause: error,
        });
      throw error;
    }
  }
  async function defaultName() {
    const { data } = await get("");
    if (
      !isRecord(data) ||
      typeof data.full_name !== "string" ||
      data.full_name.toLowerCase() !== repo.label
    )
      return invalid();
    return branchName(data.default_branch);
  }
  async function tip(name: string) {
    const { data } = await get(
      `/git/ref/heads/${name.split("/").map(encodeURIComponent).join("/")}`,
    );
    if (
      !isRecord(data) ||
      data.ref !== `refs/heads/${name}` ||
      !isRecord(data.object) ||
      data.object.type !== "commit" ||
      !isGitObjectId(data.object.sha)
    )
      return invalid();
    return data.object.sha.toLowerCase();
  }
  return { get, defaultName, tip };
}

export async function listBranches(
  grant: RepositoryGrant,
  credentials: Credentials,
  page: unknown,
  signal: AbortSignal,
): Promise<BranchPage> {
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
    throw new RepositoryError("Invalid branch list page.");
  const reader = branchReader(grant, credentials, signal);
  const [defaultBranch, { data, headers }] = await Promise.all([
    reader.defaultName(),
    reader.get(`/branches?per_page=100&page=${page}`),
  ]);
  if (!Array.isArray(data) || data.length > 100) return invalid();
  const names = data.map((row) =>
    isRecord(row) ? branchName(row.name) : invalid(),
  );
  return {
    defaultBranch,
    branches: names.filter((name) => name !== defaultBranch),
    more: hasNextPage(headers),
  };
}

export async function branchTips(
  grant: RepositoryGrant,
  credentials: Credentials,
  requested: unknown,
  signal: AbortSignal,
) {
  const branch = branchName(requested);
  const reader = branchReader(grant, credentials, signal);
  const defaultBranch = await reader.defaultName();
  if (branch === defaultBranch)
    throw new RepositoryError(
      "Choose a branch other than the repository's default branch.",
    );
  const [base, head] = await Promise.all([
    reader.tip(defaultBranch),
    reader.tip(branch),
  ]);
  return { reader, branch, defaultBranch, head, base };
}

export async function verifyBranchComparison(
  grant: RepositoryGrant,
  credentials: Credentials,
  comparison: BranchComparison,
  signal: AbortSignal,
) {
  const current = await branchTips(
    grant,
    credentials,
    comparison.branch,
    signal,
  );
  signal.throwIfAborted();
  if (
    current.head !== comparison.head ||
    current.base !== comparison.base ||
    current.defaultBranch !== comparison.defaultBranch
  )
    throw new StaleFileDiffError(branchErrors.stale);
}

export async function getBranchComparison(
  grant: RepositoryGrant,
  credentials: Credentials,
  requested: unknown,
  signal: AbortSignal,
): Promise<BranchComparison> {
  const { reader, ...tips } = await branchTips(
    grant,
    credentials,
    requested,
    signal,
  );
  // GitHub compares from the common ancestor, not directly between tip trees.
  // Use only verified commit IDs so neither a moving ref nor a same-named tag can change the diff.
  const { data } = await reader.get(
    `/compare/${tips.base}...${tips.head}?per_page=100&page=1`,
  );
  if (
    !isRecord(data) ||
    !isRecord(data.base_commit) ||
    data.base_commit.sha !== tips.base ||
    !isRecord(data.merge_base_commit) ||
    !isGitObjectId(data.merge_base_commit.sha) ||
    !Array.isArray(data.commits) ||
    !Array.isArray(data.files) ||
    data.files.length > 300 ||
    data.commits.length > 100 ||
    typeof data.total_commits !== "number" ||
    !Number.isSafeInteger(data.total_commits) ||
    data.total_commits < 0 ||
    data.commits.length !== Math.min(data.total_commits, 100)
  )
    return invalid();
  const mergeBase = data.merge_base_commit.sha.toLowerCase();
  const commits = data.commits.map((row) => {
    if (
      !isRecord(row) ||
      !isGitObjectId(row.sha) ||
      !isRecord(row.commit) ||
      typeof row.commit.message !== "string"
    )
      return invalid();
    return {
      id: row.sha,
      message: row.commit.message.split("\n", 1)[0].slice(0, 1024),
      committedAt: commitTime(row.commit),
    };
  });
  if (
    (data.total_commits === 0 &&
      (mergeBase !== tips.head || data.files.length !== 0)) ||
    (data.total_commits > 0 &&
      data.total_commits === commits.length &&
      commits.at(-1)?.id !== tips.head)
  )
    return invalid();
  let remaining = maxSnapshotChars;
  const files = data.files.map((value): BranchFile => {
    if (
      !isRecord(value) ||
      typeof value.filename !== "string" ||
      typeof value.status !== "string"
    )
      return invalid();
    const limit = Math.min(remaining, displayPatchChars);
    const { file, row } = githubFile(value, 1, limit);
    const patch =
      typeof row.patch === "string" ? row.patch.slice(0, limit) : "";
    remaining -= patch.length;
    const partial =
      !patch ||
      !!row.providerPartial ||
      typeof value.patch !== "string" ||
      value.patch.length !== patch.length;
    return {
      ...file,
      ...(patch && {
        patch,
        fingerprint: boundedPatch(
          file,
          patch,
          partial,
          undefined,
          typeof row.patchId === "string" ? row.patchId : undefined,
        ).fingerprint,
      }),
      partial,
    };
  });
  if (hasDuplicatePaths(files)) return invalid();
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        grant.url,
        tips.branch,
        tips.defaultBranch,
        tips.head,
        tips.base,
        mergeBase,
      ]),
    )
    .digest("hex");
  return {
    ...tips,
    mergeBase,
    revision,
    files: { items: files, truncated: files.length === 300 },
    commits: { items: commits, truncated: commits.length < data.total_commits },
  };
}
