import { RepositoryError } from "./errors";
import { gitObjectIdFor, isGitObjectId } from "./object-id";
import { isPinnedFile } from "./pinned-file";

export function gitlabCommitUrl(root: URL, sha: string) {
  if (!isGitObjectId(sha))
    throw new RepositoryError("GitLab did not provide a valid commit ID.");
  return new URL(`repository/commits/${sha}`, root);
}

export function gitlabRawFileUrl(root: URL, path: string, version: string) {
  if (!isPinnedFile(path, version, gitObjectIdFor("gitlab")))
    throw new RepositoryError("Invalid GitLab file path or commit ID.");
  const url = new URL(`repository/files/${encodeURIComponent(path)}/raw`, root);
  url.searchParams.set("ref", version);
  return url;
}
