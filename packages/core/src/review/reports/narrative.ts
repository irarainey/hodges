import {
  isReviewNarrative,
  withoutReviewBullets,
} from "../../contracts/reports";
import type { ReviewBudget } from "../../contracts/review-options";
import {
  type ProseField,
  ReviewFormatError,
  reviewFormatDescriptions,
  SummaryLengthError,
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

// Add missing list markers only to validated section bodies. Keep any existing
// lead-in, lists and nesting without changing the lines used for outcomeRefs.
function withSectionBullets(text: string) {
  return text
    .split(/(?=^### )/mu)
    .map((section, part) => {
      if (!part || /^- /mu.test(section)) return section;
      return section
        .split("\n")
        .map((line, i) => (i && line ? `- ${line}` : line))
        .join("\n");
    })
    .join("");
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
      `Use plain paragraphs or '- ' bullets for features. ${budget.scope === "whole PR" ? "For distinct topics, use two or more descriptive '### ' subheadings, each followed by supporting '- ' bullets. For multiple changes, start directly with the breakdown; for one change, open with a plain paragraph." : "Do not use headings."} For related changes beneath a feature bullet, indent child bullets by exactly two spaces; do not nest further. Keep the summary within ${max} words (${chars} characters) in total.`,
      "summary-layout",
      { field: "summary" },
    );
  const breaks = /\s+/gu;
  let words = 1;
  while (breaks.test(prose)) words++;
  const summary =
    budget.scope === "whole PR" && text.includes("\n### ")
      ? withSectionBullets(text)
      : text;
  if (summary.length > chars || words > max)
    throw new SummaryLengthError(words, max, chars, summary.length > chars);
  return summary;
}
