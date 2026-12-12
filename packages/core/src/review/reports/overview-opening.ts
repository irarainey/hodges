import { ReviewFormatError } from "./errors";

const units =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const scales = [
  [1e15, "quadrillion"],
  [1e12, "trillion"],
  [1e9, "billion"],
  [1e6, "million"],
  [1e3, "thousand"],
  [100, "hundred"],
] as const;

function inWords(count: number): string {
  if (count < 20) return units[count];
  if (count < 100) {
    const ten = tens[Math.floor(count / 10) - 2];
    return count % 10 ? `${ten}-${units[count % 10]}` : ten;
  }
  for (const [size, name] of scales) {
    if (count < size) continue;
    const prefix = `${inWords(Math.floor(count / size))} ${name}`;
    const rest = count % size;
    return rest
      ? `${prefix}${rest < 100 ? " and " : " "}${inWords(rest)}`
      : prefix;
  }
  throw new RangeError("Expected a non-negative integer change count.");
}

function countNotice(count: number) {
  return `There are ${inWords(count)} main changes to review.`;
}

export function displayOverviewSummary(summary: string) {
  return summary.replace(
    /^There are (\d+) main changes to review\.(?=\s|$)/u,
    (notice, digits: string) => {
      const count = Number(digits);
      return Number.isSafeInteger(count) && count >= 2
        ? countNotice(count)
        : notice;
    },
  );
}

const word = `(?:${[...units, ...tens, ...scales.map(([, name]) => name), "and"].join("|")})`;
const copiedNotice = new RegExp(
  `^(- )?There are (?:\\d+|${word}(?:[ -]${word})*) main changes to review\\.([ \\t]*\\n+|[ \\t]+|$)`,
  "u",
);

export function overviewOpening(count: unknown, summary: unknown) {
  // The field validator reports missing fields together with the required shape.
  if (count === undefined) return;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
    throw new ReviewFormatError(
      "Set changeCount to the number of distinct outcomes explained in the overview, not the number of files.",
      "invalid-fields",
    );
  if (count < 2 || typeof summary !== "string") return;

  const notice = countNotice(count);
  const source = summary
    .replaceAll("\r\n", "\n")
    .replace(/^(?:[ \t]*\n)+/u, "")
    .trimEnd();
  // A reconciliation may echo an already formatted draft. Its line references
  // include the notice only if the notice occupied a line of its own.
  const copied = copiedNotice.exec(source);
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
