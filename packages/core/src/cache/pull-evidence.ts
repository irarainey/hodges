import type { CachedFileReport, PullReport } from "../contracts/reports";
import type { PullDetails } from "../pulls/context";
import { stampFields } from "../pulls/list/review-stamp";
import { isGitObjectId } from "../repository/object-id";
import { reviewMetadata } from "../review/reports/parse";
import { digest } from "./profile";

export function fileReportGroup(
  number: number,
  profile: string,
  generation: string,
) {
  return JSON.stringify(["review-files", number, profile, generation]);
}

// Called only within one revision and review profile. An overview describes
// the inputs it assessed, not the wording, timestamp or chat ID of a rerun.
export function sameFileReviewInputs(
  previous: CachedFileReport | undefined,
  next: CachedFileReport,
) {
  if (
    !previous ||
    previous.path !== next.path ||
    previous.fingerprint !== next.fingerprint
  )
    return false;
  const a = previous.report,
    b = next.report;
  return (
    isGitObjectId(a.reviewedHead) &&
    a.reviewedHead.toLowerCase() === b.reviewedHead?.toLowerCase() &&
    !a.previous &&
    !b.previous &&
    a.model === b.model &&
    JSON.stringify(a.usedModels) === JSON.stringify(b.usedModels) &&
    a.context === b.context &&
    a.contentsDiff === b.contentsDiff &&
    a.partialDiff === b.partialDiff &&
    (a.findingCheck === "related") === (b.findingCheck === "related")
  );
}

export function currentDescription(report: PullReport, key?: string) {
  if (!report.descriptionCheck || report.descriptionCheck.key === key)
    return report;
  const { descriptionCheck: _, ...overview } = report;
  return overview;
}

// Commit links on displayed rows aren't part of the diff the model reviewed.
export function reviewFileList(files: PullDetails["files"]) {
  return {
    ...files,
    items: files.items.map(({ path, status, previousPath }) => ({
      path,
      status,
      previousPath,
    })),
  };
}

export function pullEvidenceKeys(details: PullDetails) {
  const metadata = reviewMetadata(details);
  const files = reviewFileList(details.files);
  return {
    files,
    fileList: digest(files),
    evidence: digest([
      metadata,
      files,
      details.queueStamp,
      ...(metadata.partial ? [details.title, details.description] : []),
    ]),
  };
}

// Older caches stored only the combined evidence hash. Use the original
// wording when available; don't guess missing text from a truncated Azure stamp.
export function matchesLegacyFiles(
  details: PullDetails,
  stamp?: string,
  evidence?: string,
) {
  const fields = stampFields(stamp);
  const title = fields?.[3],
    description = fields?.[4];
  return (
    typeof title === "string" &&
    typeof description === "string" &&
    pullEvidenceKeys({ ...details, queueStamp: stamp, title, description })
      .evidence === evidence
  );
}
