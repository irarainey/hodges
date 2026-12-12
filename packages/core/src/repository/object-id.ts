export function isGitObjectId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
}

export function isComparisonRevision(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\["[0-9a-f]{40}","[0-9a-f]{40}"\]$/i.test(value)
  );
}

export function isComparisonAtHead(revision: unknown, head: unknown) {
  return (
    isGitObjectId(head) &&
    isComparisonRevision(revision) &&
    revision.toLowerCase().startsWith(`["${head.toLowerCase()}",`)
  );
}

export function outdatedReviewHead(reviewed: unknown, current: unknown) {
  return isGitObjectId(reviewed) &&
    isGitObjectId(current) &&
    reviewed.toLowerCase() !== current.toLowerCase()
    ? reviewed
    : undefined;
}
