import { createHash } from "node:crypto";
import type { Credentials } from "../contracts/account";
import type { BranchComparison } from "../contracts/branches";
import { hasDuplicatePaths } from "../pulls/github-files";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { azureBranchComparison } from "./azure";
import { branchErrors, invalid } from "./errors";
import { githubComparison } from "./github";
import { gitlabComparison } from "./gitlab";
import { branchName } from "./name";
import { type BranchReader, branchReader } from "./refs";

export { listBranches } from "./refs";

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
  return pinnedBranchComparison(reader, grant.url, tips);
}

export async function pinnedBranchComparison(
  reader: BranchReader,
  url: string,
  tips: Pick<BranchComparison, "branch" | "defaultBranch" | "base" | "head">,
): Promise<BranchComparison> {
  const compare =
    reader.provider === "azure"
      ? azureBranchComparison
      : reader.provider === "gitlab"
        ? gitlabComparison
        : githubComparison;
  const result = await compare(reader, tips.base, tips.head);
  reader.signal.throwIfAborted();
  if (hasDuplicatePaths(result.files.items)) return invalid();
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        url,
        tips.branch,
        tips.defaultBranch,
        tips.head,
        tips.base,
        result.mergeBase,
      ]),
    )
    .digest("hex");
  return { ...tips, ...result, revision };
}
