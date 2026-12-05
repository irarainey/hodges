import {
  type DescriptionAssessment,
  isDescriptionNote,
  isDescriptionVerdict,
} from "../../contracts/reports";
import type { PullDetails } from "../../pulls/context";
import { parseData, ReviewFormatError, reviewMetadata } from "../reports/parse";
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
  const { verdict, note } = parseData(content);
  if (
    !isDescriptionVerdict(verdict) ||
    (note !== null && !isDescriptionNote(note)) ||
    (!note && (verdict === "Misleading" || verdict === "Incorrect"))
  )
    throw new ReviewFormatError(
      "Return JSON with a verdict and a plain-language note of at most 240 characters. Use null for the note if there is no useful context. Explain a mismatch in your own words.",
    );
  if (!note || verdict === "Clear") return { verdict };
  const words = (text: string) =>
    text
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? "";
  const paraphrase = words(note);
  if (
    [evidence.title, evidence.description].some((text) => {
      const source = words(text ?? "");
      return (
        source.includes(paraphrase) ||
        (source.split(" ").length >= 4 && paraphrase.includes(source))
      );
    })
  )
    throw new ReviewFormatError(
      "Paraphrase the file-backed context or mismatch; do not copy the title or description.",
    );
  return { verdict, note };
}
