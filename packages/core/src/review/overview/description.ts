import {
  type DescriptionAssessment,
  descriptionReasonProblem,
  isDescriptionNote,
  isDescriptionVerdict,
} from "../../contracts/reports";
import type { PullDetails } from "../../pulls/context";
import { parseData } from "../reports/json";
import { ReviewFormatError, reviewMetadata } from "../reports/parse";
import { type ChangeEvidence, pullEvidence } from "./evidence";

export function descriptionEvidence(
  details: PullDetails,
  changes: ChangeEvidence[],
  excludedFiles: number,
) {
  const {
    title,
    description,
    coverage,
    changes: selected,
  } = pullEvidence(
    details,
    changes,
    "whole PR",
    excludedFiles,
    null,
    0,
    undefined,
    undefined,
    reviewMetadata(details),
  );
  return {
    title,
    description,
    coverage,
    files: selected.map((change) => ({
      path: change.path,
      ...(change.previousPath && { previousPath: change.previousPath }),
      status: change.status,
      ...("partial" in change && change.partial && { partial: true }),
      summary:
        "review" in change
          ? change.review.summary
          : "summary" in change
            ? change.summary
            : undefined,
    })),
  };
}

export type DescriptionEvidence = ReturnType<typeof descriptionEvidence>;

export function parseDescriptionAssessment(
  content: string,
  evidence: DescriptionEvidence,
): DescriptionAssessment {
  const data = parseData(content);
  const { verdict, explanation, note } = data;
  if (
    Object.keys(data).some(
      (key) => !["verdict", "explanation", "note"].includes(key),
    )
  )
    throw new ReviewFormatError(
      "Return only verdict, explanation, and the optional note.",
      "invalid-fields",
    );
  if (!isDescriptionVerdict(verdict))
    throw new ReviewFormatError(
      "Set verdict to Clear, Good description, Misleading, or Incorrect.",
      "description-verdict",
    );
  if (
    !explanation ||
    typeof explanation !== "object" ||
    !("reason" in explanation) ||
    Object.keys(explanation).length !== 1 ||
    typeof explanation.reason !== "string"
  )
    throw new ReviewFormatError(
      "Return explanation as an object containing only a text reason.",
      "description-explanation",
    );
  const { reason } = explanation;
  const problem = descriptionReasonProblem(reason);
  if (problem)
    throw new ReviewFormatError(
      "Use one or two sentences or '- ' bullets explaining the verdict. Indent a child bullet by two spaces below a parent. Keep the entire reason within 80 words and 640 characters; don't repeat the verdict or list reviewed files.",
      problem,
    );
  if (
    note != null &&
    (verdict !== "Good description" || !isDescriptionNote(note))
  )
    throw new ReviewFormatError(
      "Only Good description may add a one-line context note of at most 240 characters; otherwise omit it.",
      "description-note",
    );
  const words = (text: string) =>
    text
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? "";
  const sources = [
    words(evidence.title ?? ""),
    words(evidence.description ?? ""),
  ];
  if (
    [
      reason,
      ...(reason.includes("\n") ? reason.split(/\r?\n/u).filter(Boolean) : []),
      ...(note ? [note] : []),
    ].some((text) => {
      const paraphrase = words(text);
      return sources.some(
        (source) =>
          source.includes(paraphrase) ||
          (source.split(" ").length >= 4 && paraphrase.includes(source)),
      );
    })
  )
    throw new ReviewFormatError(
      "Paraphrase the file-backed context or mismatch; do not copy the title or description.",
      "description-copied-wording",
    );
  return {
    verdict,
    explanation: { reason },
    ...(note && { note }),
  };
}
