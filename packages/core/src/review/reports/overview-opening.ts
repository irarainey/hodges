import { ReviewFormatError } from "./errors";

export function overviewOpening(count: unknown, summary: unknown) {
  // The field validator reports missing fields together with the required shape.
  if (count === undefined) return;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
    throw new ReviewFormatError(
      "Set changeCount to the number of distinct outcomes explained in the overview, not the number of files.",
      "invalid-fields",
    );
  if (count < 2 || typeof summary !== "string") return;

  const notice = `There are ${count} main changes to review.`;
  const source = summary
    .replaceAll("\r\n", "\n")
    .replace(/^(?:[ \t]*\n)+/u, "")
    .trimEnd();
  // A reconciliation may echo an already formatted draft. Its line references
  // include the notice only if the notice occupied a line of its own.
  const copied =
    /^(- )?There are \d+ main changes to review\.([ \t]*\n+|[ \t]+|$)/u.exec(
      source,
    );
  const separate = copied?.[2].includes("\n") ?? false;
  const body = copied
    ? (separate ? "" : (copied[1] ?? "")) + source.slice(copied[0].length)
    : source;
  const hasPreface = /^### /mu.test(body)
    ? !body.startsWith("### ")
    : /^- /mu.test(body) && !body.startsWith("- ");
  if (!body.trim() || hasPreface)
    throw new ReviewFormatError(
      "Start directly with the first change heading or bullet. Move any unique introductory detail into its change instead of previewing the breakdown; Hodges supplies the count.",
      "invalid-summary",
    );
  return {
    summary: `${notice}\n\n${body}`,
    source,
    addedLines: separate ? 0 : 1,
  };
}
