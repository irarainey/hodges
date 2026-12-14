import { parseRepository } from "./address";
import { RepositoryError } from "./errors";
import { gitObjectIdFor } from "./object-id";
import { isPinnedFile } from "./pinned-file";

// Source outside a diff is viewed on the provider, at the reviewed commit,
// under the user's own sign-in. No renderer-supplied path is read by a host.
export function sourceLineUrl(
  repository: string,
  head: string,
  path: string,
  line: number,
) {
  const file = path.replace(/^\//, "");
  const repo = parseRepository(repository);
  if (
    !isPinnedFile(file, head, gitObjectIdFor(repo.provider)) ||
    !Number.isSafeInteger(line) ||
    line < 1
  )
    return;
  if (repo.provider === "azure") {
    const params = new URLSearchParams({
      _a: "contents",
      path: `/${file}`,
      version: `GC${head}`,
      line: String(line),
      lineEnd: String(line),
      lineStartColumn: "1",
      lineEndColumn: "1",
      lineStyle: "plain",
    });
    return `${repo.url}?${params}`;
  }
  const encoded = file.split("/").map(encodeURIComponent).join("/");
  return `${repo.url}/${repo.provider === "gitlab" ? "-/" : ""}blob/${head}/${encoded}#L${line}`;
}

export function isPinnedBlobLineUrl(url: string) {
  const match =
    /^(https:\/\/(?:github|gitlab)\.com\/[^?#]+?)\/(?:-\/)?blob\/([a-f\d]{40}(?:[a-f\d]{24})?)\/([^?#]+)#L([1-9]\d*)$/iu.exec(
      url,
    );
  if (!match) return false;
  try {
    return (
      sourceLineUrl(
        match[1],
        match[2],
        decodeURIComponent(match[3]),
        Number(match[4]),
      ) === url
    );
  } catch (error) {
    if (error instanceof URIError || error instanceof RepositoryError)
      return false;
    throw error;
  }
}
