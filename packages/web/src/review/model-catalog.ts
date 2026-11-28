import type { ReviewModel } from "@workspace/core/contracts";

const families: [RegExp, string][] = [
  [/\b(?:gpt|openai|o[1-9]\d*)\b/i, "OpenAI"],
  [/\b(?:claude|anthropic)\b/i, "Anthropic"],
  [/\b(?:gemini|gemma|google)\b/i, "Google"],
  [/\b(?:grok|xai)\b/i, "xAI"],
  [/\b(?:mai|phi|microsoft)\b/i, "Microsoft"],
  [/\b(?:llama|meta)\b/i, "Meta"],
  [/\b(?:mistral|codestral)\b/i, "Mistral"],
  [/\bdeepseek\b/i, "DeepSeek"],
];
const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

// The catalog has no release dates. Compare version components across variants
// (e.g. Claude Opus and Sonnet), not the names of those variants.
function version(model: ReviewModel) {
  const number = /\d+(?:\.\d+|-\d{1,2}(?!\d))*/;
  return (
    (model.name.match(number) ?? model.id.match(number))?.[0].replaceAll(
      "-",
      ".",
    ) ?? ""
  );
}

function snapshot(model: ReviewModel) {
  return (
    model.id.match(/\b20\d{2}-?\d{2}-?\d{2}\b/)?.[0].replaceAll("-", "") ?? ""
  );
}

export function groupModels(models: readonly ReviewModel[]) {
  const groups = new Map<string, ReviewModel[]>();
  for (const model of models) {
    const family = families.find(([pattern]) =>
      pattern.test(`${model.id} ${model.name}`),
    );
    const label = family?.[1] ?? model.provider ?? "Other";
    const group = groups.get(label);
    if (group) group.push(model);
    else groups.set(label, [model]);
  }
  return [...groups]
    .sort(
      ([a], [b]) =>
        Number(a === "Other") - Number(b === "Other") || collator.compare(a, b),
    )
    .map(([label, options]) => ({
      label,
      options: options.sort(
        (a, b) =>
          collator.compare(version(b), version(a)) ||
          collator.compare(snapshot(b), snapshot(a)) ||
          collator.compare(a.name, b.name),
      ),
    }));
}
