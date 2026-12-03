export function isGitObjectId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
}

export function outdatedReviewHead(reviewed: unknown, current: unknown) {
  return isGitObjectId(reviewed) &&
    isGitObjectId(current) &&
    reviewed.toLowerCase() !== current.toLowerCase()
    ? reviewed
    : undefined;
}
