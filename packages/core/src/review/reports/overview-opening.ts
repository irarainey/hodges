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

function countNotice(words: string, request: "PR" | "MR" | "branch" = "PR") {
  if (request === "branch")
    return `There are ${words} main changes on this branch.`;
  return `There are ${words} main changes implemented in this ${request}.`;
}

export function overviewBodyWords(max: number, count?: number) {
  // On a first review the model chooses the count. Reserve a multiword opening.
  const opening =
    count === undefined
      ? 16
      : count < 2
        ? 0
        : countNotice(inWords(count)).split(" ").length;
  return max - opening;
}

const word = `(?:${[...units, ...tens, ...scales.map(([, name]) => name), "and"].join("|")})`;
// Saved reviews and reconciliation drafts may still have the earlier opening.
const countedSentence = `There are (\\d+|${word}(?:[ -]${word})*) main changes (?:to review|implemented in this (?:PR|MR)|on this branch)\\.`;
const countOnly = new RegExp(`^${countedSentence}$`, "u");
export function isOverviewCountNotice(text: string) {
  return countOnly.test(text);
}
const savedNotice = new RegExp(`^${countedSentence}(?=\\s|$)`, "u");
const copiedNotice = new RegExp(
  `^(- )?${countedSentence}([ \\t]*\\n+|[ \\t]+|$)`,
  "u",
);

export function displayOverviewSummary(
  summary: string,
  request: "PR" | "MR" | "branch" = "PR",
) {
  return summary.replace(savedNotice, (notice, words: string) => {
    if (!/^\d/u.test(words)) return countNotice(words, request);
    const count = Number(words);
    return Number.isSafeInteger(count) && count >= 2
      ? countNotice(inWords(count), request)
      : notice;
  });
}

export function overviewOpening(
  count: unknown,
  summary: unknown,
  expected?: number,
) {
  // The field validator reports missing fields together with the required shape.
  if (count === undefined) return;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
    throw new ReviewFormatError(
      "Set changeCount to the number of distinct outcomes explained in the overview, not the number of files.",
      "invalid-fields",
    );
  if (expected !== undefined && count !== expected)
    throw new ReviewFormatError(
      `The same reviewed comparison has ${expected} meaningful changes. Use that grouping for changeCount and the explanation, not a count of individual edits or findings. Do not invent changes.`,
      "overview-change-count",
    );
  if (typeof summary !== "string") return;
  const source = summary
    .replaceAll("\r\n", "\n")
    .replace(/^(?:[ \t]*\n)+/u, "")
    .trimEnd();
  // A reconciliation may echo an already formatted draft.
  const copied = copiedNotice.exec(source);
  if (count < 2) {
    if (copied)
      throw new ReviewFormatError(
        "Remove the multiple-change opening. Open directly with the effect when changeCount is one, or explain why there is no meaningful change when it is zero.",
        "overview-change-count",
      );
    return;
  }
  const separate = copied?.[3].includes("\n") ?? false;
  const body = copied
    ? (separate ? "" : (copied[1] ?? "")) + source.slice(copied[0].length)
    : source;
  if (!body.startsWith("### "))
    throw new ReviewFormatError(
      "Start directly with a descriptive '### ' subheading for the first change. Give every change its own subheading with supporting '- ' bullets beneath it; don't use a flat list or a recap. Hodges supplies the opening count.",
      "summary-layout",
      { field: "summary" },
    );
  const headings = body.match(/^### /gmu)?.length ?? 0;
  if (headings !== count)
    throw new ReviewFormatError(
      `Explain each of the ${count} meaningful changes under its own descriptive '### ' subheading. Keep supporting details with their change. Make changeCount agree with the breakdown.`,
      "overview-change-count",
    );
  return {
    summary: `${countNotice(inWords(count))}\n\n${body}`,
    body,
    copiedLine: separate,
  };
}
