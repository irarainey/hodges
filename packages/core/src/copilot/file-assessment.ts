import type { ReviewLength } from "../contracts/review-options";
import { reviewBudget } from "../contracts/review-options";
import { type ReviewPatch, reviewContext } from "../diff/patch";
import { findingCheckInstruction, reviewPrompt } from "../prompts/builder";
import { parseFileReport, ReviewFormatError } from "../review/reports/parse";
import { fileReviewProfile, scorecardAreas } from "../review/reports/risk";

export function fileAssessment(change: ReviewPatch, length?: ReviewLength) {
  // Block reports are intermediate evidence; only the final explanation needs
  // the reader's chosen length. Keep the same scorecard and finding checks.
  const budget = reviewBudget("file", change.partial ? "short" : length);
  const profile = fileReviewProfile(change.path);
  const prompt = reviewPrompt("file", budget, profile);
  const check = change.findingCheck;
  return {
    task: {
      ...prompt,
      fileDraft: !check,
      action: check ? ("validateFinding" as const) : ("assessFile" as const),
      ...(check && {
        instruction: `${prompt.instruction}\n\n${findingCheckInstruction}`,
      }),
      maxOutputTokens: budget.maxOutputTokens,
      evidence: {
        path: change.path,
        previousPath: change.previousPath,
        status: change.status,
        patch: change.patch,
        partial: change.partial,
        ...(change.segment && {
          lineFragment: {
            ...change.segment,
            units:
              "UTF-16 code units within the original line; omitted text is reviewed separately",
          },
        }),
        context: reviewContext(change) ?? "diff-only",
        postChangeFile: change.fileContext,
        ...(check && { draft: check.draft, relatedFiles: check.related }),
      },
    },
    parse(content: string, model?: string) {
      const report = parseFileReport(content, budget, change.patch, profile);
      if (
        check &&
        (report.findings.some(
          (f) =>
            !check.draft.findings.some(
              (d) =>
                d.area === f.area &&
                d.kind === f.kind &&
                d.side === f.side &&
                d.startLine === f.startLine &&
                d.endLine === f.endLine,
            ),
        ) ||
          scorecardAreas(report.scores).some(
            ({ key, score }) =>
              (score === 3 || score === 4) &&
              !scorecardAreas(check.draft.scores).some(
                (a) => a.key === key && a.score !== null && a.score >= score,
              ),
          ))
      )
        throw new ReviewFormatError(
          "Validate only the draft's serious findings. Do not add a finding, move its anchor or increase its severity.",
        );
      return { ...report, model };
    },
  };
}
