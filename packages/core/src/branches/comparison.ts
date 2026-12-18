import { createHash } from "node:crypto";
import type { Credentials } from "../contracts/account";
import type { BranchComparison } from "../contracts/branches";
import { hasDuplicatePaths } from "../pulls/github-files";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { azureBranchComparison, verifyAzureDeferred } from "./azure";
import { branchErrors, invalid } from "./errors";
import { githubComparison } from "./github";
import { gitlabComparison } from "./gitlab";
import { branchName } from "./name";
import {
  type BranchReader,
  type BranchTarget,
  branchReader,
  comparisonTarget,
  requireSourceBranch,
} from "./refs";

export { listBranches } from "./refs";

export function validateBranchRevision(revision: unknown) {
  if (typeof revision !== "string" || !/^[0-9a-f]{64}$/u.test(revision))
    throw new RepositoryError("Invalid branch comparison revision.");
  return revision;
}

export async function branchTips(
  grant: RepositoryGrant,
  credentials: Credentials,
  requested: unknown,
  signal: AbortSignal,
  target?: BranchTarget,
  expectedTarget?: string,
) {
  const branch = branchName(requested);
  const reader = branchReader(grant, credentials, signal);
  const saved = target?.();
  const defaultBranch = await comparisonTarget(reader, saved);
  if (expectedTarget !== undefined && defaultBranch !== expectedTarget)
    throw new StaleFileDiffError(branchErrors.stale);
  requireSourceBranch(branch, defaultBranch);
  const [base, head] = await Promise.all([
    reader.tip(defaultBranch),
    reader.tip(branch),
  ]);
  const confirmTarget = () => {
    if (target?.() !== saved) throw new StaleFileDiffError(branchErrors.stale);
  };
  confirmTarget();
  return { reader, confirmTarget, branch, defaultBranch, head, base };
}

export async function verifyBranchComparison(
  grant: RepositoryGrant,
  credentials: Credentials,
  comparison: BranchComparison,
  signal: AbortSignal,
  target?: BranchTarget,
) {
  const current = await branchTips(
    grant,
    credentials,
    comparison.branch,
    signal,
    target,
    comparison.defaultBranch,
  );
  signal.throwIfAborted();
  if (current.head !== comparison.head || current.base !== comparison.base)
    throw new StaleFileDiffError(branchErrors.stale);
}

export async function getBranchComparison(
  grant: RepositoryGrant,
  credentials: Credentials,
  requested: unknown,
  signal: AbortSignal,
  target?: BranchTarget,
  selected?: string,
): Promise<BranchComparison> {
  const { reader, confirmTarget, ...tips } = await branchTips(
    grant,
    credentials,
    requested,
    signal,
    target,
  );
  const comparison = await pinnedBranchComparison(
    reader,
    grant.url,
    tips,
    selected,
  );
  confirmTarget();
  return comparison;
}

export async function pinnedBranchComparison(
  reader: BranchReader,
  url: string,
  tips: Pick<BranchComparison, "branch" | "defaultBranch" | "base" | "head">,
  selected?: string,
): Promise<BranchComparison> {
  const compare =
    reader.provider === "azure"
      ? azureBranchComparison
      : reader.provider === "gitlab"
        ? gitlabComparison
        : githubComparison;
  const result = await compare(reader, tips.base, tips.head, selected);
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

export async function verifyDeferredBranchFiles(
  grant: RepositoryGrant,
  credentials: Credentials,
  comparison: BranchComparison,
  paths: readonly string[],
  signal: AbortSignal,
) {
  if (
    !paths.length ||
    !comparison.files.items.some((file) => file.deferred && !file.fingerprint)
  )
    return;
  const reader = branchReader(grant, credentials, signal);
  if (reader.provider === "azure")
    await verifyAzureDeferred(reader, comparison, new Set(paths));
}
