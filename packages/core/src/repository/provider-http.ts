import type { parseRepository, RepositoryGrant } from "./address";
import {
  isProviderServerStatus,
  RepositoryAccessError,
  RepositoryError,
} from "./errors";
import { providerRateLimit } from "./rate-limit";

type Provider = ReturnType<typeof parseRepository>["provider"];
const names = {
  github: "GitHub",
  gitlab: "GitLab",
  azure: "Azure DevOps",
} as const;

// Use only the status and throttle headers. Error bodies, status text and
// provider-supplied links can contain private repository or credential data.
export function providerHttpFailure(
  response: Response,
  provider: Provider,
  auth: RepositoryGrant["auth"],
) {
  const { status } = response;
  const name = names[provider];
  const limited = providerRateLimit(response, name);
  if (limited) return limited;
  if (isProviderServerStatus(status))
    return new RepositoryError(
      `${name} could not complete the repository read (HTTP ${status}). Retry later. If it persists, check the ${name} service status.`,
      status,
    );
  if (status === 401) {
    const remedy =
      provider === "github" && auth === "github"
        ? "Choose Reconnect GitHub in Preferences → Account, or use a separate repository token."
        : "Check whether the repository token was copied correctly, expired or revoked. If needed, replace it in Setup.";
    return new RepositoryAccessError(
      `${name} rejected ${auth === "github" ? "this sign-in" : "the repository token"} (HTTP 401). ${remedy}`,
      status,
    );
  }
  if (status === 403 || status === 404) {
    const reason =
      status === 404
        ? `${name} could not find this resource or this credential cannot see it (HTTP 404). Check the repository URL.`
        : `${name} denied read access (HTTP 403).`;
    const remedy =
      provider === "gitlab"
        ? "Check access to the project, the token's Reporter role or higher, and its read_api scope."
        : provider === "azure"
          ? "Check the PAT's organisation and Code: Read scope, and that its owner has Read permission on the repository."
          : auth === "github"
            ? "Check that the Hodges GitHub App is installed on the repository owner's account, includes this repository, and has Pull requests: Read-only for PRs or Contents: Read-only for repository contents."
            : "Check the token's resource owner, selected repository and read-only permissions: Pull requests for PRs or Contents for repository contents. An organisation may also require approval.";
    return new RepositoryAccessError(`${reason} ${remedy}`, status);
  }
}
