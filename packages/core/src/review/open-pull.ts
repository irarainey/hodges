import type { ReviewCache } from "../cache/review-cache";
import {
  descriptionCheckStatus,
  type PullOpenUpdate,
  usedFileContents,
} from "../contracts/reports";
import { recordHandledException } from "../observability/host-diagnostics";
import { withSourceReadPhase } from "../observability/source-read-metrics";
import type { PullContext } from "../pulls/context";
import { gitlabChangedFiles } from "../pulls/list/gitlab-metadata";
import {
  azureDescriptionVersion,
  queueStamp,
  queueVersion,
} from "../pulls/list/item";
import { isCount } from "../pulls/list/row";
import { descriptionKey } from "../pulls/revision";
import type { PreparedPulls } from "../pulls/snapshots/prepared-pulls";
import { parseRepository } from "../repository/address";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
import { outdatedReviewHead } from "../repository/object-id";
import { repositoryReader } from "../repository/reader";
import type { ReviewRequest } from "./job";

export async function canReadReviewedCommit(
  reader: Pick<
    ReturnType<typeof repositoryReader>,
    "github" | "gitlab" | "get"
  > &
    Pick<PullContext, "immutable">,
  root: URL,
  witness?: string,
) {
  if (!witness) return false;
  try {
    await withSourceReadPhase(
      "freshness",
      () =>
        reader.immutable?.check(witness) ??
        confirmCommitRead(reader, root, witness),
    );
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
  onPreview?: (value: PullOpenUpdate) => void | Promise<void>,
) {
  // Preview, file links and saved reviews can require the same access proof.
  // Share it only within this authorized PR open and for the exact commit.
  const access = new Map<string, boolean>();
  const checkAccess: typeof canReadReviewedCommit = async (
    reader,
    root,
    witness,
  ) => {
    if (!witness) return false;
    const previous = access.get(witness);
    if (previous !== undefined) return previous;
    const allowed = await canReadReviewedCommit(reader, root, witness);
    access.set(witness, allowed);
    return allowed;
  };
  const checkRead = reviews.guardRead(grant.url, number);
  const { details, snapshot, feedback } = await prepared.open(
    grant,
    credentials,
    number,
    signal,
    onPreview &&
      (async (wording, ctx, lifetime, pending) => {
        const {
          source: { revision, after },
          listing,
        } = await pending;
        const stamp = queueStamp(ctx.pr, ctx.github, revision);
        lifetime.throwIfAborted();
        const files = listing?.details?.files;
        const changedFiles = files
          ? { count: files.items.length, truncated: files.truncated }
          : ctx.github && isCount(ctx.pr.changed_files)
            ? { count: ctx.pr.changed_files, truncated: false }
            : ctx.gitlab
              ? gitlabChangedFiles(ctx.pr.changes_count)
              : undefined;
        const head = typeof after === "string" ? after : undefined;
        const opening = reviews.openingReview(
          grant.url,
          number,
          { headCommit: head, revision, queueStamp: stamp },
          model,
          length,
          guidance,
        );
        const { saved, current } = opening;
        const coverage = saved?.report.coverage;
        const commits = listing?.details?.commits;
        const commitCount = commits
          ? { count: commits.items.length, truncated: commits.truncated }
          : ctx.github && isCount(ctx.pr.commits)
            ? { count: ctx.pr.commits, truncated: false }
            : current
              ? saved?.commitCount
              : undefined;
        async function canPreview(head?: string) {
          if (!head) return false;
          try {
            return await checkAccess(ctx, ctx.root, head);
          } catch (error) {
            lifetime.throwIfAborted();
            if (!(error instanceof RepositoryError)) throw error;
            // A historical commit can be unavailable even when the current PR
            // still opens. Leave the normal restore to check its own witness.
            recordHandledException("restore-review", error);
            return false;
          }
        }
        const allowed =
          saved &&
          ((ctx.github &&
            !coverage?.contextualFiles &&
            (!!coverage || !opening.file)) ||
            (await canPreview(saved.reviewedHead)));
        const fileReviewLevel =
          opening.file && ((current && allowed) || (await canPreview(head)))
            ? opening.file
            : undefined;
        const commitReviewLevel =
          opening.commit && (await canPreview(head))
            ? opening.commit
            : undefined;
        lifetime.throwIfAborted();
        const check = saved?.report.descriptionCheck;
        const descriptionStatus =
          allowed && wording.description.trim()
            ? descriptionCheckStatus(
                !outdatedReviewHead(saved.reviewedHead, head) &&
                  check?.key === descriptionKey({ ...wording, revision })
                  ? check
                  : undefined,
              )
            : undefined;
        const count =
          changedFiles ??
          (allowed && current && coverage
            ? {
                count: coverage.listed + (coverage.excludedFiles ?? 0),
                truncated: coverage.listTruncated,
              }
            : undefined);
        const shared = {
          ...(count && { changedFiles: count }),
          ...(fileReviewLevel && { fileReviewLevel }),
          ...(descriptionStatus && { descriptionStatus }),
        };
        const tabBadges = {
          ...shared,
          ...(commitCount && { commitCount }),
          ...(allowed && { reviewLevel: saved.report.level }),
          ...(commitReviewLevel && { commitReviewLevel }),
        };
        if (Object.keys(tabBadges).length) await onPreview({ tabBadges });
        lifetime.throwIfAborted();
        const preview = { ...wording, ...shared };
        if (!allowed) return onPreview(preview);
        const { summary, scores, level, sources } = saved.report;
        const fullCoverage = opening.coverage();
        await onPreview({
          ...preview,
          savedOverview: {
            summary,
            scores,
            level,
            ...(sources && { sources }),
            ...(fullCoverage && { coverage: fullCoverage }),
          },
        });
      }),
    (ctx, head) => checkAccess(ctx, ctx.root, head),
  );
  signal.throwIfAborted();
  checkRead(details);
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
    const commit = witness ?? details.headCommit;
    const reader = repositoryReader(grant, credentials, signal);
    const allowed = await checkAccess(reader, await reader.pullsUrl(), commit);
    if (!allowed) {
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
  }
  signal.throwIfAborted();
  chats?.restore(grant.url, number, restored);
  return { ...restored, ...feedback, snapshot };
}
