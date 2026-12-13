import type { workspacePreferences } from "../config/workspace-preferences";
import type { Credentials } from "../contracts/account";
import { recordHandledException } from "../observability/host-diagnostics";
import { readPullPage } from "../pulls/list/read-page";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { branchReader } from "./refs";

type Preferences = ReturnType<typeof workspacePreferences> | undefined;

export function repositoryBranchTarget(preferences: Preferences, url: string) {
  return () => preferences?.read()?.repositoryPreferences[url]?.defaultBranch;
}

export async function checkRepositoryConnection(
  preferences: Preferences,
  grant: RepositoryGrant,
  credentials: Credentials,
  signal: AbortSignal,
) {
  await readPullPage(grant, credentials, 1, { signal, compare: false });
  const { url } = grant;
  const targetBranch = repositoryBranchTarget(preferences, url);
  if (!preferences || targetBranch() !== undefined) return;
  let defaultBranch: string;
  try {
    defaultBranch = await branchReader(
      grant,
      credentials,
      signal,
    ).defaultName();
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    // An empty repository or limited metadata access must not prevent PR reads.
    recordHandledException("branch-comparison", error);
    return;
  }
  // Commit only after the grant is saved. Another request may have set an
  // explicit target while provider metadata or the encrypted vault was pending.
  return () => {
    signal.throwIfAborted();
    if (targetBranch() === undefined)
      preferences.update({
        changes: {
          repository: { action: "add", url },
          repositoryPreference: { url, defaultBranch },
        },
      });
  };
}
