import type { CachedFileReport } from "../../contracts/reports";
import { githubPreview, modified } from "../../diff/preview";
import type { ProviderFile } from "../../pulls/snapshots/patches";
import { isGitObjectId } from "../../repository/object-id";

// Only the wording check needs the summary without the source text. The
// caller has just verified GitHub Contents access at this head; the complete
// provider patch's fingerprint also binds the previously verified blob SHA.
export function githubDescriptionFile(
  entry: ProviderFile,
  file: CachedFileReport | undefined,
  verifiedHead: string,
) {
  if (
    !file ||
    file.path !== entry.file.path ||
    file.report.previous ||
    file.report.context !== "whole-file" ||
    file.report.contentsDiff ||
    file.report.reviewedHead !== verifiedHead ||
    !modified(entry.file.status) ||
    !isGitObjectId(entry.row.sha) ||
    entry.row.providerPartial !== false
  )
    return;
  const change = githubPreview(entry);
  if (
    change.kind === "patch" &&
    !change.partial &&
    change.fingerprint === file.fingerprint
  )
    return {
      ...entry.file,
      patch: change.patch,
      partial: false,
      review: file.report,
    };
}
