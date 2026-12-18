import { isBranchName } from "../branches/name";
import { parseRepository } from "./address";
import { RepositoryError } from "./errors";

export function isSuggestedPullTitle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 100 &&
    value === value.trim() &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}

export function createPullUrl(
  repository: string,
  source: string,
  target: string,
  title?: string,
) {
  if (!isBranchName(source) || !isBranchName(target) || source === target)
    return;
  const { url, provider } = parseRepository(repository);
  const params = new URLSearchParams();
  if (provider === "azure") {
    params.set("sourceRef", source);
    params.set("targetRef", target);
    if (isSuggestedPullTitle(title)) params.set("title", title);
    return `${url}/pullrequestcreate?${params}`;
  }
  if (provider === "gitlab") {
    params.set("merge_request[source_branch]", source);
    params.set("merge_request[target_branch]", target);
    if (isSuggestedPullTitle(title)) params.set("merge_request[title]", title);
    return `${url}/-/merge_requests/new?${params}`;
  }
  params.set("quick_pull", "1");
  if (isSuggestedPullTitle(title)) params.set("title", title);
  return `${url}/compare/${encodeURIComponent(target)}...${encodeURIComponent(source)}?${params}`;
}

// Only admit links the branch toolbar itself could have constructed.
export function isCreatePullUrl(url: string) {
  const match =
    /^(https:\/\/[^?#]+?)\/(?:compare\/([^/?#]+)\.\.\.([^/?#]+)|-\/merge_requests\/new|pullrequestcreate)\?([^#]+)$/.exec(
      url,
    );
  if (!match) return false;
  const [, repository, base, head, query] = match;
  const params = new URLSearchParams(query);
  try {
    const source = head
      ? decodeURIComponent(head)
      : (params.get("merge_request[source_branch]") ?? params.get("sourceRef"));
    const target = base
      ? decodeURIComponent(base)
      : (params.get("merge_request[target_branch]") ?? params.get("targetRef"));
    const title = params.get("title") ?? params.get("merge_request[title]");
    return (
      !!source &&
      !!target &&
      createPullUrl(repository, source, target, title ?? undefined) === url
    );
  } catch (error) {
    if (error instanceof URIError || error instanceof RepositoryError)
      return false;
    throw error;
  }
}
