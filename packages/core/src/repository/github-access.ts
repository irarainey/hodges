function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A PR-list 404 deliberately does not distinguish an unknown repo from a hidden one.
// Use the same credential for all checks; never follow links or echo provider bodies.
export async function explainGitHub404(
  label: string,
  init: RequestInit,
  requestId: string | null,
): Promise<{ message: string; reconnect?: true }> {
  async function inspect(path: string) {
    try {
      const response = await fetch(`https://api.github.com/${path}`, init);
      const data: unknown = response.ok ? await response.json() : null;
      return { status: response.status, data: record(data) ? data : null };
    } catch (error) {
      // A failed diagnostic must not replace the original PR-list error.
      recordHandledException("access-probe", error);
      return { status: null, data: null };
    }
  }

  const [user, repo] = await Promise.all([
    inspect("user"),
    inspect(`repos/${label}`),
  ]);
  const login = user.data?.login;
  const identity =
    typeof login === "string" && /^[a-z\d_-]{1,100}$/i.test(login)
      ? `Signed in as @${login}.`
      : "Could not verify the signed-in GitHub account.";
  const prefix = `GitHub returned HTTP 404 for pull requests on ${label}. ${identity}`;
  if (repo.data?.has_pull_requests === false)
    return {
      message: `${prefix} Pull requests are disabled on this repository. Its owner can enable them in Settings → General → Features.`,
    };

  const visibility = repo.data
    ? "This credential can see the repository."
    : repo.status === 404
      ? "The repository itself is not visible to this credential either."
      : "Could not verify repository visibility.";
  const [owner] = label.split("/");
  const detail = `${prefix} ${visibility}`;

  // Bound optional lookups and distinguish incomplete pages from a confirmed absence.
  async function find(
    path: string,
    key: string,
    matches: (item: Record<string, unknown>) => boolean,
  ) {
    let count = 0;
    for (let page = 1; page <= 5 && !init.signal?.aborted; page++) {
      const { data } = await inspect(`${path}?per_page=100&page=${page}`);
      const items = data?.[key];
      if (!Array.isArray(items) || !items.every(record)) break;
      const item = items.find(matches);
      if (item) return item;
      count += items.length;
      if (typeof data?.total_count === "number" && count >= data.total_count)
        return null;
      if (!items.length) break;
    }
    return undefined;
  }
  const install = await find(
    "user/installations",
    "installations",
    (item) =>
      record(item.account) &&
      typeof item.account.login === "string" &&
      item.account.login.toLowerCase() === owner,
  );
  if (install === null)
    return {
      reconnect: true,
      message: `${detail} This sign-in sees no installation of this app on ${owner}. In Setup, choose “Install or configure the GitHub App”. Install it on ${owner} and select this repository. If the owner must approve the installation, retry after approval.`,
    };
  if (!install || !record(install.permissions))
    return {
      message: `${detail} Could not verify the app installation on ${owner}. Open https://github.com/${label} with the same account and check the owner's installed app settings.`,
    };
  if (typeof install.suspended_at === "string")
    return {
      message: `${detail} The GitHub App installation on ${owner} is suspended. Ask the installation owner to check its status.`,
    };
  const permission = install.permissions.pull_requests;
  if (permission !== "read" && permission !== "write")
    return {
      reconnect: true,
      message: `${detail} The installation on ${owner} has not granted pull request read access. Check for a pending permission update in that installation's settings.`,
    };
  const granted = `${detail} The installation on ${owner} grants pull request read access.`;
  const id = install.id;
  const repository =
    typeof id === "number" && Number.isSafeInteger(id) && id > 0
      ? await find(
          `user/installations/${id}/repositories`,
          "repositories",
          (item) =>
            typeof item.full_name === "string" &&
            item.full_name.toLowerCase() === label,
        )
      : undefined;
  if (repository === null)
    return {
      reconnect: true,
      message: `${granted} GitHub does not list ${label} among the repositories accessible to this sign-in through that installation. Compare the repository URL and the signed-in account's access with the installation's repository selection.`,
    };
  if (!repository)
    return {
      message: `${granted} Could not verify whether this sign-in can access ${label} through the installation. Check its repository selection.`,
    };
  const reference =
    requestId && /^[a-f\d:]{1,80}$/i.test(requestId)
      ? ` (request ID: ${requestId})`
      : "";
  return {
    message: `${granted} GitHub also lists this repository for this sign-in. No broader permission is indicated. If the 404 persists, contact GitHub Support about the pull request endpoint${reference}.`,
  };
}

import { recordHandledException } from "../observability/host-diagnostics";
