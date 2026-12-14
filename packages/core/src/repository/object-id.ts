import type { parseRepository } from "./address";

export function isGitObjectId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
}

function isGitLabObjectId(value: unknown): value is string {
  return (
    isGitObjectId(value) ||
    (typeof value === "string" && /^[a-f0-9]{64}$/i.test(value))
  );
}

export function gitObjectIdFor(
  provider: ReturnType<typeof parseRepository>["provider"],
) {
  return provider === "gitlab" ? isGitLabObjectId : isGitObjectId;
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
