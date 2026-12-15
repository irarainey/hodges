import { RepositoryError } from "./errors";

export type RepositoryGrant =
  | { url: string; auth: "github" }
  | { url: string; auth: "token"; token: string };

export type RepositoryInput =
  | (RepositoryGrant & { expectedAccess?: "disconnected" | "token" })
  | {
      url: string;
      auth: "token";
      tokenFrom: string;
      expectedAccess: "disconnected";
    };

// A batch choice shown in one window must not overwrite a different access
// method established in another. This condition is not part of a saved grant.
export function checkExpectedAccess(input: unknown, current?: RepositoryGrant) {
  if (!input || typeof input !== "object" || !("expectedAccess" in input))
    return;
  if (
    input.expectedAccess !== "disconnected" &&
    !(
      input.expectedAccess === "token" &&
      "auth" in input &&
      input.auth === "token"
    )
  )
    throw new RepositoryError("Invalid repository access check.");
  if (input.expectedAccess !== (current?.auth ?? "disconnected"))
    throw new RepositoryError(
      "Repository access has changed. Check it in Setup.",
    );
}

export function validatePullNumber(number: unknown) {
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1)
    throw new RepositoryError("Invalid pull request number.");
  return number;
}

export function parseRepository(input: unknown) {
  const invalid = () =>
    new RepositoryError(
      "Enter an HTTPS GitHub, GitLab or Azure DevOps repository URL without credentials, a query or a fragment.",
    );
  if (typeof input !== "string" || input.length > 1500) throw invalid();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw invalid();
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.password ||
    url.search ||
    url.hash
  )
    throw invalid();
  const parts = url.pathname
    .replace(/^\/|\/$/g, "")
    .split("/")
    .map((part) => {
      let name: string;
      try {
        name = decodeURIComponent(part);
      } catch {
        throw invalid();
      }
      if (
        !/^[\p{L}\p{N}_. ()&'-]+$/u.test(name) ||
        name === "." ||
        name === ".." ||
        name !== name.trim()
      )
        throw invalid();
      return name;
    });
  if (url.hostname === "github.com" && !url.username && parts.length === 2) {
    const [owner, repo] = parts.map((s) => s.toLowerCase());
    const name = repo.replace(/\.git$/, "");
    if (
      !/^[a-z0-9-]+$/.test(owner) ||
      !/^[a-z0-9_.-]+$/.test(name) ||
      name === "." ||
      name === ".."
    )
      throw invalid();
    return {
      provider: "github" as const,
      label: `${owner}/${name}`,
      url: `https://github.com/${owner}/${name}`,
      endpoint: `https://api.github.com/repos/${owner}/${name}`,
    };
  }
  if (url.hostname === "gitlab.com" && !url.username && parts.length >= 2) {
    const project = parts.map((part) => part.toLowerCase());
    project[project.length - 1] = project[project.length - 1].replace(
      /\.git$/,
      "",
    );
    if (
      !project.every((part) => /^[a-z0-9_][a-z0-9_.-]*$/.test(part)) ||
      /^(?:admin|api|assets|dashboard|explore|groups|help|oauth|profile|projects|search|users)$/.test(
        project[0],
      )
    )
      throw invalid();
    const label = project.join("/");
    return {
      provider: "gitlab" as const,
      label,
      url: `https://gitlab.com/${label}`,
      endpoint: `https://gitlab.com/api/v4/projects/${encodeURIComponent(label)}`,
    };
  }
  if (
    url.hostname === "dev.azure.com" &&
    parts.length === 4 &&
    parts[2] === "_git"
  ) {
    const [org, project, , repo] = parts.map(encodeURIComponent);
    // Azure's HTTPS clone URL repeats the organisation before the host.
    if (url.username && url.username.toLowerCase() !== org.toLowerCase())
      throw invalid();
    const base = `https://dev.azure.com/${org}/${project}`;
    return {
      provider: "azure" as const,
      label: `${parts[0]}/${parts[1]}/${parts[3]}`,
      url: `${base}/_git/${repo}`,
      endpoint: `${base}/_apis/git/repositories/${repo}`,
    };
  }
  throw invalid();
}

export function validateGrant(input: unknown): RepositoryGrant {
  if (
    !input ||
    typeof input !== "object" ||
    !("url" in input) ||
    !("auth" in input)
  )
    throw new RepositoryError("Invalid repository settings.");
  const repo = parseRepository(input.url);
  if (input.auth === "github" && repo.provider === "github")
    return { url: repo.url, auth: "github" };
  if (
    input.auth === "token" &&
    "token" in input &&
    typeof input.token === "string" &&
    /^[\x21-\x7e]{1,8192}$/.test(input.token)
  ) {
    return { url: repo.url, auth: "token", token: input.token };
  }
  throw new RepositoryError("Enter a read-only token for this repository.");
}

type Repository = ReturnType<typeof parseRepository>;

export function sameRepositoryOwner(a: Repository, b: Repository) {
  // The first component is the GitHub owner, GitLab root group or Azure organisation.
  return (
    a.provider === b.provider &&
    a.label.split("/")[0].toLowerCase() === b.label.split("/")[0].toLowerCase()
  );
}

function connectionInput(input: unknown) {
  if (!input || typeof input !== "object" || !("tokenFrom" in input))
    return validateGrant(input);
  if (
    !("url" in input) ||
    !("auth" in input) ||
    input.auth !== "token" ||
    "token" in input ||
    !("expectedAccess" in input) ||
    input.expectedAccess !== "disconnected"
  )
    throw new RepositoryError("Invalid saved token request.");
  const target = parseRepository(input.url);
  const source = parseRepository(input.tokenFrom);
  if (!sameRepositoryOwner(target, source) || target.url === source.url)
    throw new RepositoryError("Enter a token for this repository owner.");
  return { url: target.url, tokenFrom: source.url };
}

// A saved-token reference is a connection request, never a persisted grant.
export function repositoryConnection(input: unknown) {
  const request = connectionInput(input);
  return {
    url: request.url,
    tokenFrom: "tokenFrom" in request ? request.tokenFrom : undefined,
    resolve(repositories: readonly RepositoryGrant[]): RepositoryGrant {
      checkExpectedAccess(
        input,
        repositories.find((item) => item.url === request.url),
      );
      if (!("tokenFrom" in request)) return request;
      const saved = repositories.find((item) => item.url === request.tokenFrom);
      if (saved?.auth !== "token")
        throw new RepositoryError(
          "The saved token is no longer available. Enter a token.",
        );
      return { url: request.url, auth: "token", token: saved.token };
    },
  };
}
