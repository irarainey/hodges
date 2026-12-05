import { RepositoryError } from "./errors";
import { gitlabCommitUrl } from "./gitlab-urls";
import { isGitObjectId } from "./object-id";
import type { repositoryReader } from "./reader";

type Reader = Pick<
  ReturnType<typeof repositoryReader>,
  "github" | "gitlab" | "get"
>;

export async function confirmCommitRead(
  reader: Reader,
  root: URL,
  witness: unknown,
) {
  if (!isGitObjectId(witness))
    throw new RepositoryError(
      "Cannot verify read access to the reviewed commit.",
    );
  const endpoint = reader.gitlab
    ? gitlabCommitUrl(root, witness)
    : new URL(`${reader.github ? "git/commits" : "commits"}/${witness}`, root);
  if (!reader.github && !reader.gitlab)
    endpoint.searchParams.set("api-version", "7.1");
  const { data } = await reader.get(endpoint);
  const key = reader.github ? "sha" : reader.gitlab ? "id" : "commitId";
  if (!data || typeof data !== "object" || Reflect.get(data, key) !== witness)
    throw new RepositoryError(
      "Cannot verify read access to the reviewed commit.",
    );
}
