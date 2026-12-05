import type { ReviewCache } from "../cache/review-cache";
import { usedFileContents } from "../contracts/reports";
import { recordHandledException } from "../observability/host-diagnostics";
import { azureDescriptionVersion, queueVersion } from "../pulls/list/item";
import { descriptionKey } from "../pulls/revision";
import type { PreparedPulls } from "../pulls/snapshots/prepared-pulls";
import { parseRepository } from "../repository/address";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
import { repositoryReader } from "../repository/reader";
import type { ReviewRequest } from "./job";

export async function canReadReviewedCommit(
  reader: Pick<
    ReturnType<typeof repositoryReader>,
    "github" | "gitlab" | "get"
  >,
  root: URL,
  witness?: string,
) {
  if (!witness) return false;
  try {
    await confirmCommitRead(reader, root, witness);
    return true;
  } catch (error) {
    if (
      error instanceof RepositoryError &&
      (error.status === 403 || error.status === 404)
    ) {
      recordHandledException("restore-review", error);
      return false;
    }
    throw error;
  }
}

export async function openReviewedPull(
  prepared: PreparedPulls,
  reviews: ReviewCache,
  {
    grant,
    credentials,
    number,
    signal,
    model,
    length,
    guidance,
    chats,
  }: ReviewRequest,
) {
  const { details, snapshot, feedback } = await prepared.open(
    grant,
    credentials,
    number,
    signal,
  );
  signal.throwIfAborted();
  const restored = reviews.restoreDisplayed(
    grant.url,
    number,
    details,
    model,
    length,
    guidance,
  );
  const cached = restored.cached;
  restored.descriptionKey = descriptionKey(details);
  const repo = parseRepository(grant.url);
  restored.version = await queueVersion(details.queueStamp);
  if (repo.provider === "azure")
    restored.descriptionVersion = await azureDescriptionVersion(
      details.description,
    );
  if (!cached) return { ...restored, ...feedback, snapshot };
  const ids = new Set(
    [...(cached.commits ?? []), ...(cached.commitHistory ?? [])].map(
      ({ id }) => id,
    ),
  );
  const contextual =
    cached.pull?.coverage?.contextualFiles ||
    cached.files.some((file) => usedFileContents(file.report));
  const witness =
    ids.values().next().value ?? (contextual ? details.headCommit : undefined);
  if (
    repo.provider === "gitlab" ||
    (repo.provider === "github" && (witness || contextual))
  ) {
    // A live PR read establishes Pull requests permission, not Contents permission,
    // which was needed for commit diffs and whole-file context.
    const reader = repositoryReader(grant, credentials, signal);
    if (
      !(await canReadReviewedCommit(
        reader,
        await reader.pullsUrl(),
        witness ?? details.headCommit,
      ))
    ) {
      if (repo.provider === "gitlab") {
        delete restored.cached;
        return { ...restored, ...feedback, snapshot };
      }
      if (cached.pull?.coverage?.contextualFiles) delete cached.pull;
      cached.files = cached.files.filter(
        (file) => !usedFileContents(file.report),
      );
      delete cached.commitHistory;
      if (ids.size)
        cached.commits = [...ids].map((id) => ({
          id,
          error:
            "Cannot restore this commit review. Check Contents: Read-only access on GitHub.",
        }));
      if (
        !cached.outdatedHead &&
        !cached.pull &&
        !cached.files.length &&
        !cached.commits?.length
      )
        delete restored.cached;
    }
    signal.throwIfAborted();
  }
  chats?.restore(grant.url, number, restored);
  return { ...restored, ...feedback, snapshot };
}
