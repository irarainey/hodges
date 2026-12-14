import { digest } from "../cache/profile";
import type { ChatContext } from "../chat/conversation";
import type { ReviewChats } from "../chat/review-chats";
import type { BranchComparison } from "../contracts/branches";
import type { CachedFileReport, PullReport } from "../contracts/reports";
import { boundedPatch } from "../diff/preview";

type Chats = Pick<ReviewChats, "capture" | "withDiscussion">;
type Source = NonNullable<ChatContext["branchSource"]>;

// An Azure file can become unreadable even though the commits and paths still exist.
export function branchWitnesses(comparison: BranchComparison) {
  const files = new Map(
    comparison.files.items.map((file) => [
      file.path,
      file.partial && !file.deferred ? undefined : file.fingerprint,
    ]),
  );
  const overview = digest([
    comparison.files.truncated,
    comparison.files.items.map((f) => [
      f.path,
      f.previousPath,
      f.status,
      f.deferred ? null : f.fingerprint,
      f.partial,
    ]),
    comparison.commits,
  ]);
  return { files, overview };
}

export function branchSource(
  comparison: BranchComparison,
  witness: string,
  deferred?: [string, string][],
): Source {
  const { base, head, defaultBranch, revision } = comparison;
  return {
    base,
    head,
    defaultBranch,
    revision,
    witness,
    ...(deferred?.length && { deferred }),
  };
}

export function branchChatContexts(
  chats: Chats,
  url: string,
  comparison: BranchComparison,
) {
  const { branch, head, revision } = comparison;
  const entries = new Map(comparison.files.items.map((f) => [f.path, f]));
  const comparisonInfo = {
    branch,
    defaultBranch: comparison.defaultBranch,
    base: comparison.base,
    mergeBase: comparison.mergeBase,
    head,
  };
  return {
    file(file: CachedFileReport): CachedFileReport {
      const entry = entries.get(file.path);
      if (
        !entry ||
        ((!entry.patch || entry.partial) && !entry.deferred) ||
        entry.fingerprint !== file.fingerprint
      )
        return file;
      const report = chats.capture(
        url,
        branch,
        file.report,
        {
          label: `File: ${file.path}`,
          filePath: file.path,
          head,
          needsContents: true,
          branchSource: branchSource(comparison, file.fingerprint),
          evidence: {
            comparison: comparisonInfo,
            ...(entry.patch
              ? {
                  change: boundedPatch(
                    {
                      path: entry.path,
                      previousPath: entry.previousPath,
                      status: entry.status,
                    },
                    entry.patch,
                  ),
                }
              : { savedReviewOnly: true }),
          },
        },
        { identity: [revision, file.fingerprint] },
      );
      return chats.withDiscussion(url, branch, { ...file, report });
    },
    overview(report: PullReport, files: CachedFileReport[], evidence?: object) {
      return chats.capture(
        url,
        branch,
        report,
        {
          label: "Branch review",
          head,
          needsContents: true,
          branchSource: branchSource(
            comparison,
            branchWitnesses(comparison).overview,
            files
              .filter((file) => entries.get(file.path)?.deferred)
              .map((file) => [file.path, file.fingerprint]),
          ),
          evidence: {
            comparison: comparisonInfo,
            reviewedChange: evidence ?? {
              coverage: report.coverage,
              savedFileReviews: files.slice(0, 12).map((f) => ({
                path: f.path,
                summary: f.report.summary.slice(0, 500),
              })),
            },
          },
        },
        { identity: revision },
      );
    },
  };
}
