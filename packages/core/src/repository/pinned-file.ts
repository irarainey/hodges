import { isGitObjectId } from "./object-id";

export function isPinnedFile(
  path: string,
  version: unknown,
): version is string {
  return (
    isGitObjectId(version) &&
    !/[\\\p{Cc}]/u.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
  );
}
