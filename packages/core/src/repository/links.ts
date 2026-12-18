import { sourceDiffLines } from "../diff/lines";
import type { FilePatch } from "../diff/patch";
import { parseRepository, validatePullNumber } from "./address";
import { isCreatePullUrl } from "./create-pull";
import { RepositoryError } from "./errors";
import { gitObjectIdFor, isGitObjectId } from "./object-id";
import { isPinnedBlobLineUrl } from "./source-line";

export function pullRequestUrl(repository: string, number: number) {
  validatePullNumber(number);
  const repo = parseRepository(repository);
  const route = {
    github: "pull",
    gitlab: "-/merge_requests",
    azure: "pullrequest",
  };
  return `${repo.url}/${route[repo.provider]}/${number}`;
}

export function commitUrl(repository: string, hash: string) {
  const repo = parseRepository(repository);
  if (!gitObjectIdFor(repo.provider)(hash)) return;
  return `${repo.url}/${repo.provider === "gitlab" ? "-/" : ""}commit/${hash}`;
}

export function parsePullRequestUrl(url: string) {
  const match =
    /^(https:\/\/.+)\/(?:pull|pullrequest|-\/merge_requests)\/([1-9]\d*)$/.exec(
      url,
    );
  if (!match) return;
  try {
    const number = Number(match[2]);
    if (pullRequestUrl(match[1], number) === url)
      return { repository: match[1], number };
  } catch (error) {
    if (!(error instanceof RepositoryError)) throw error;
  }
}

export interface DiffLineRange {
  side: "before" | "after";
  start: number;
  end: number;
}

function validateDiffRange({ start, end }: DiffLineRange) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    end < start ||
    end === Number.MAX_SAFE_INTEGER
  )
    throw new RepositoryError("Invalid PR comment location.");
}

function azureLineParams(patch: string, range: DiffLineRange) {
  const endRow = Array.from(sourceDiffLines(patch)).find(
    ([, line]) => line[range.side] === range.end,
  );
  if (!endRow)
    throw new RepositoryError("Selected lines are not in this file diff.");
  // Azure takes inclusive line numbers and an exclusive UTF-16 end column.
  // The diff prefix contributes the extra column; CR from CRLF does not.
  const endColumn = patch.split("\n")[endRow[0]].replace(/\r$/, "").length;
  return {
    line: String(range.start),
    lineEnd: String(range.end),
    lineStartColumn: "1",
    lineEndColumn: String(Math.max(1, endColumn)),
    lineStyle: "plain",
  };
}

export function azureFileSelectionUrl(
  pull: string,
  file: Pick<FilePatch, "path" | "previousPath" | "commits" | "patch">,
  range: DiffLineRange,
  lineAnchorOnly = false,
) {
  const commit = file.commits?.[range.side];
  if (!isGitObjectId(commit)) return;
  const parsed = parsePullRequestUrl(pull);
  if (!parsed?.repository.startsWith("https://dev.azure.com/")) return;
  validateDiffRange(range);
  const path = (range.side === "before" && file.previousPath) || file.path;
  const params = new URLSearchParams({
    _a: "contents",
    path: path.startsWith("/") ? path : `/${path}`,
    version: `GC${commit}`,
    ...(lineAnchorOnly
      ? {
          line: String(range.start),
          lineEnd: String(range.start),
          lineStartColumn: "1",
          lineEndColumn: "1",
          lineStyle: "plain",
        }
      : azureLineParams(file.patch, range)),
  });
  return `${parsed.repository}?${params}`;
}

// The provider handles authentication and posting. Only navigate to the diff.
export async function preparePullDiffLink(
  pull: string,
  { path, patch }: Pick<FilePatch, "path" | "patch">,
) {
  const parsed = parsePullRequestUrl(pull);
  if (!parsed || !path)
    throw new RepositoryError("Invalid PR comment location.");
  const { provider } = parseRepository(parsed.repository);
  if (provider !== "azure") {
    const digest = await crypto.subtle.digest(
      provider === "gitlab" ? "SHA-1" : "SHA-256",
      new TextEncoder().encode(path),
    );
    const hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    if (provider === "gitlab") {
      // GitLab's diff view identifies context lines by their old line number.
      const before = new Map<number, number>();
      for (const line of sourceDiffLines(patch).values())
        if (line.before !== undefined && line.after !== undefined)
          before.set(line.after, line.before);
      return (range: DiffLineRange) => {
        validateDiffRange(range);
        const line =
          range.side === "before"
            ? range.start
            : (before.get(range.start) ?? `A${range.start}`);
        return `${pull}/diffs#line_${hash.slice(0, 9)}_${line}`;
      };
    }
    return (range: DiffLineRange) => {
      validateDiffRange(range);
      const side = range.side === "before" ? "L" : "R";
      return `${pull}/files#diff-${hash}${side}${range.start}${range.start === range.end ? "" : `-${side}${range.end}`}`;
    };
  }
  return (range: DiffLineRange) => {
    validateDiffRange(range);
    const params = new URLSearchParams({
      _a: "files",
      path: path.startsWith("/") ? path : `/${path}`,
      ...(range.side === "after" && azureLineParams(patch, range)),
    });
    return `${pull}?${params}`;
  };
}

// Only open canonical provider pages outside the desktop app.
export function isRepositoryPageUrl(url: string) {
  if (
    parsePullRequestUrl(url) ||
    isPinnedBlobLineUrl(url) ||
    isCreatePullUrl(url)
  )
    return true;
  const githubDiff =
    /^(https:\/\/github\.com\/[^?#]+)\/files#diff-[a-f0-9]{64}([LR])[1-9]\d*(?:-\2[1-9]\d*)?$/.exec(
      url,
    );
  if (githubDiff) return !!parsePullRequestUrl(githubDiff[1]);
  const gitlabDiff =
    /^(https:\/\/gitlab\.com\/[^?#]+)\/diffs#line_[a-f0-9]{9}_A?[1-9]\d*$/.exec(
      url,
    );
  if (gitlabDiff) return !!parsePullRequestUrl(gitlabDiff[1]);
  const azureDiff =
    /^(https:\/\/dev\.azure\.com\/[^?#]+)\?_a=files&path=%2F(?:%[0-9A-F]{2}|[\w.*+-])+(?:&line=[1-9]\d*&lineEnd=[1-9]\d*&lineStartColumn=1&lineEndColumn=[1-9]\d*&lineStyle=plain)?$/.exec(
      url,
    );
  if (azureDiff) return !!parsePullRequestUrl(azureDiff[1]);
  const azureContents =
    /^(https:\/\/dev\.azure\.com\/[^?#]+)\?_a=contents&path=%2F(?:%[0-9A-F]{2}|[\w.*+-])+&version=GC[\da-fA-F]{40}&line=[1-9]\d*&lineEnd=[1-9]\d*&lineStartColumn=1&lineEndColumn=[1-9]\d*&lineStyle=plain$/.exec(
      url,
    );
  const match =
    /^(https:\/\/[^/]+\/.+?)\/(?:-\/)?commit\/([a-fA-F0-9]{40}(?:[a-fA-F0-9]{24})?)$/.exec(
      url,
    );
  try {
    if (azureContents)
      return parseRepository(azureContents[1]).url === azureContents[1];
    return match
      ? commitUrl(match[1], match[2]) === url
      : parseRepository(url).url === url;
  } catch (error) {
    if (error instanceof RepositoryError) return false;
    throw error;
  }
}
