import {
  isComparisonRevision,
  isGitObjectId,
} from "../../repository/object-id";

// queueStamp records [head, base, target, title, body]. Unknown formats
// cannot prove that two different stamps refer to the same comparison.
export function stampFields(stamp?: string): unknown[] | undefined {
  if (!stamp?.startsWith("[")) return;
  try {
    const fields: unknown = JSON.parse(stamp);
    if (
      Array.isArray(fields) &&
      fields.length === 5 &&
      typeof fields[0] === "string"
    )
      return fields;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

export function sameComparison(a?: string, b?: string) {
  if (a === b) return true;
  const left = stampFields(a),
    right = stampFields(b);
  return !!left && !!right && [0, 1, 2].every((i) => left[i] === right[i]);
}

// Azure's lastMerge* tips can catch up after the iteration has been reviewed.
// A list row alone can confirm source catch-up, not a different target tip.
export function stampAtRevision(
  url: string,
  revision?: string,
  stamp?: string,
  tips: "comparison" | "source" = "comparison",
) {
  if (
    !url.startsWith("https://dev.azure.com/") ||
    !isComparisonRevision(revision)
  )
    return stamp;
  const fields = stampFields(stamp);
  if (!fields || !isGitObjectId(fields[0])) return stamp;
  const [head, base]: [string, string] = JSON.parse(revision);
  fields[0] = head;
  if (tips === "comparison") fields[1] = base;
  return JSON.stringify(fields);
}
