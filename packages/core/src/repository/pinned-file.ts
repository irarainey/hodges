import { isGitObjectId } from "./object-id";

export function isPinnedFile(
  path: string,
  version: unknown,
  objectId = isGitObjectId,
): version is string {
  return (
    objectId(version) &&
    !/[\\\p{Cc}]/u.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
  );
}
