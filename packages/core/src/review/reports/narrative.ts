import {
  isReviewNarrative,
  withoutReviewBullets,
} from "../../contracts/reports";
import type { ReviewBudget } from "../../contracts/review-options";
import {
  type ProseField,
  ReviewFormatError,
  reviewFormatDescriptions,
} from "./errors";
import { reviewProseRule } from "./prose";
import type { RiskArea } from "./risk";

export function requireProse(
  text: string,
  field: ProseField,
  scoreArea?: RiskArea,
) {
  const rule = reviewProseRule(text);
  if (rule)
    throw new ReviewFormatError(
      `Correct the ${field.replace("-", " ")}${scoreArea ? ` for ${scoreArea}` : ""}: ${reviewFormatDescriptions[rule]} Leave the other supported fields unchanged.`,
      rule,
      { field, scoreArea },
    );
}

export function narrative(value: unknown, budget: ReviewBudget) {
  const { max, chars } = budget.summary;
  const text =
    typeof value === "string"
      ? value
          .replaceAll("\r\n", "\n")
          .replace(/^(?:[ \t]*\n)+/u, "")
          .trimEnd()
      : "";
  const prose = withoutReviewBullets(
    budget.scope === "whole PR" ? text.replace(/^### /gm, "") : text,
  );
  requireProse(prose, "summary");
  if (!isReviewNarrative(text, budget.scope))
    throw new ReviewFormatError(
      `Use plain paragraphs or '- ' bullets for features. ${budget.scope === "whole PR" ? "For distinct topics, use two or more descriptive '### ' subheadings, each followed by its explanation. For multiple changes, start directly with the breakdown; for one change, open with a plain paragraph." : "Do not use headings."} For related changes beneath a feature bullet, indent child bullets by exactly two spaces; do not nest further. Keep the summary within ${max} words (${chars} characters) in total.`,
      "summary-layout",
      { field: "summary" },
    );
  if (text.length > chars || prose.split(/\s+/u, max + 1).length > max)
    throw new ReviewFormatError(
      `Shorten only the summary to at most ${max} words and ${chars} characters. Keep its distinct outcomes and the other supported fields.`,
      text.length > chars ? "summary-character-limit" : "summary-word-limit",
      { field: "summary" },
    );
  return text;
}
