import { isBranchName } from "../branches/name";
import type { PullDraft } from "../contracts/branches";
import { parseRepository } from "./address";
import { RepositoryError } from "./errors";

function plainLine(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= limit &&
    value === value.trim() &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}

export function isSuggestedPullTitle(value: unknown): value is string {
  return plainLine(value, 100);
}

export function isPullDraft(value: unknown): value is PullDraft {
  return (
    !!value &&
    typeof value === "object" &&
    "title" in value &&
    isSuggestedPullTitle(value.title) &&
    "bullets" in value &&
    Array.isArray(value.bullets) &&
    value.bullets.length >= 1 &&
    value.bullets.length <= 3 &&
    value.bullets.every(
      (line: unknown) =>
        plainLine(line, 120) && !/^(?:[-*+] |\/)|https?:\/\//iu.test(line),
    )
  );
}

export function createPullUrl(
  repository: string,
  source: string,
  target: string,
  title?: string,
  bullets?: string[],
) {
  if (!isBranchName(source) || !isBranchName(target) || source === target)
    return;
  const { url, provider } = parseRepository(repository);
  const params = new URLSearchParams();
  let path: string;
  if (provider === "azure") {
    path = "pullrequestcreate";
    params.set("sourceRef", source);
    params.set("targetRef", target);
  } else if (provider === "gitlab") {
    path = "-/merge_requests/new";
    params.set("merge_request[source_branch]", source);
    params.set("merge_request[target_branch]", target);
  } else {
    path = `compare/${encodeURIComponent(target)}...${encodeURIComponent(source)}`;
    params.set("quick_pull", "1");
  }
  if (isSuggestedPullTitle(title))
    params.set(provider === "gitlab" ? "merge_request[title]" : "title", title);
  if (bullets !== undefined) {
    if (!isPullDraft({ title, bullets })) return;
    const field =
      provider === "github"
        ? "body"
        : provider === "gitlab"
          ? "merge_request[description]"
          : "description";
    params.set(field, bullets.map((line) => `- ${line}`).join("\n"));
  }
  return `${url}/${path}?${params}`;
}

// Only admit links the branch toolbar itself could have constructed.
export function isCreatePullUrl(url: string) {
  const match =
    /^(https:\/\/[^?#]+?)\/(?:compare\/([^/?#]+)|-\/merge_requests\/new|pullrequestcreate)\?([^#]+)$/.exec(
      url,
    );
  if (!match) return false;
  const [, repository, comparison, query] = match;
  const [base, head, extra] = comparison?.split("...", 3) ?? [];
  if (comparison && (!base || !head || extra !== undefined)) return false;
  const params = new URLSearchParams(query);
  try {
    const source = head
      ? decodeURIComponent(head)
      : (params.get("merge_request[source_branch]") ?? params.get("sourceRef"));
    const target = base
      ? decodeURIComponent(base)
      : (params.get("merge_request[target_branch]") ?? params.get("targetRef"));
    const title = params.get("title") ?? params.get("merge_request[title]");
    const description =
      params.get("body") ??
      params.get("merge_request[description]") ??
      params.get("description");
    const bullets = description
      ?.split("\n")
      .map((line) => line.replace(/^- /, ""));
    return (
      !!source &&
      !!target &&
      createPullUrl(repository, source, target, title ?? undefined, bullets) ===
        url
    );
  } catch (error) {
    if (error instanceof URIError || error instanceof RepositoryError)
      return false;
    throw error;
  }
}
