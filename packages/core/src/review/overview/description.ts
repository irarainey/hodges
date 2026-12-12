import {
  type DescriptionAssessment,
  isDescriptionExplanation,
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
    ) ||
    !isDescriptionVerdict(verdict) ||
    !isDescriptionExplanation(explanation) ||
    Object.keys(explanation).length !== 1 ||
    (note != null &&
      (verdict !== "Good description" || !isDescriptionNote(note)))
  )
    throw new ReviewFormatError(
      "Return a verdict and an explanation object containing only a reason. Use one or two sentences or '- ' bullets. Related details may be child bullets indented by exactly two spaces below a parent bullet; don't nest further. Keep the whole reason within 80 words and 640 characters. Do not list reviewed files. Only Good description may add a separate one-line context note of at most 240 characters.",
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
      explanation.reason,
      ...(explanation.reason.includes("\n")
        ? explanation.reason.split(/\r?\n/u).filter(Boolean)
        : []),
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
    );
  return {
    verdict,
    explanation: { reason: explanation.reason },
    ...(note && { note }),
  };
}
