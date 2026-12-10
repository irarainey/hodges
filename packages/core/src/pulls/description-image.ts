import type { Credentials } from "../contracts/account";
import { githubContentsUrl, itemUrl } from "../diff/file-contents";
import { parseRepository, type RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { gitlabRawFileUrl } from "../repository/gitlab-urls";
import { isGitObjectId } from "../repository/object-id";
import { repositoryReader } from "../repository/reader";
import { isRecord, type PullContext, pullResources } from "./context";
import {
  type DescriptionImageCache,
  descriptionImageSelection,
} from "./description-image-cache";
import { fileSource } from "./revision";

export {
  DescriptionImageCache,
  descriptionImageSelection,
} from "./description-image-cache";

const unavailable = () =>
  new RepositoryError(
    "This image cannot be previewed here. Open the PR on the provider website to view it.",
  );
const githubMedia = new Set([
  "raw.githubusercontent.com",
  "user-images.githubusercontent.com",
  "private-user-images.githubusercontent.com",
  "github-production-user-asset-6210df.s3.amazonaws.com",
  "camo.githubusercontent.com",
]);

function publicImage(url: URL, signal: AbortSignal, etag?: string) {
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !(
      githubMedia.has(url.hostname) ||
      (url.hostname === "github.com" &&
        /^\/user-attachments\/assets\/[\da-f-]{36}$/i.test(url.pathname))
    )
  )
    throw unavailable();
  // Signed media redirects can change origins. This path never has credentials.
  return fetch(url, {
    signal,
    redirect: "manual",
    credentials: "omit",
    headers: etag ? { "If-None-Match": etag } : undefined,
  });
}

function pathParts(path: string) {
  const parts = path.replace(/^(?:\.\/|\/)/u, "").split("/");
  try {
    return parts.map((part) => {
      const name = decodeURIComponent(part);
      if (!name || name === "." || name === ".." || /[/\\\p{Cc}]/u.test(name))
        throw unavailable();
      return name;
    });
  } catch (error) {
    if (error instanceof URIError) throw unavailable();
    throw error;
  }
}

async function resolveSource(
  ctx: PullContext,
  src: string,
  number: number,
  repository: string,
  commentHead?: string,
): Promise<{
  url: URL;
  accept?: "application/octet-stream" | "application/vnd.github.raw+json";
}> {
  if (src.length > 8192 || src.includes("\\") || src.startsWith("//"))
    throw unavailable();
  if (ctx.gitlab) {
    let path = src;
    const absolute = URL.canParse(src);
    if (absolute) {
      const url = new URL(src);
      if (url.origin !== ctx.root.origin || url.username || url.password)
        throw unavailable();
      path = url.pathname;
    }
    if (path.startsWith("/-/project/")) {
      const prefix = `/-/project/${ctx.pr.project_id}/uploads/`;
      if (!Number.isSafeInteger(ctx.pr.project_id) || !path.startsWith(prefix))
        throw unavailable();
      path = `/uploads/${path.slice(prefix.length)}`;
    } else {
      const project = new URL(parseRepository(repository).url).pathname;
      const prefix = [`${project}/uploads/`, `${project}/-/uploads/`].find(
        (prefix) => path.startsWith(prefix),
      );
      if (prefix) path = `/uploads/${path.slice(prefix.length)}`;
      else if (absolute) throw unavailable();
    }
    const parts = pathParts(path.split(/[?#]/, 1)[0]);
    if (path.startsWith("/uploads/")) {
      const [, secret, filename] = parts;
      if (parts.length !== 3 || !/^[a-f0-9]{32}$/i.test(secret))
        throw unavailable();
      return {
        url: new URL(
          `uploads/${secret}/${encodeURIComponent(filename)}`,
          ctx.root,
        ),
        accept: "application/octet-stream",
      };
    }
    const after = commentHead ?? (await fileSource(ctx)).after;
    if (!isGitObjectId(after)) throw unavailable();
    return {
      url: gitlabRawFileUrl(ctx.root, parts.join("/"), after),
      accept: "application/octet-stream",
    };
  }
  const attachmentBase = `${ctx.root.pathname}/${number}/attachments/`;
  let attachmentName: string | undefined;
  if (URL.canParse(src)) {
    const url = new URL(src);
    if (ctx.github) return { url };
    if (url.origin !== ctx.root.origin || url.username || url.password)
      throw unavailable();
    const project = isRecord(ctx.pr.repository) && ctx.pr.repository.project;
    const aliases = [attachmentBase];
    if (isRecord(project) && typeof project.id === "string") {
      const parts = attachmentBase.split("/");
      parts[2] = encodeURIComponent(project.id);
      aliases.push(parts.join("/"));
    }
    const base = aliases.find((path) =>
      url.pathname.toLowerCase().startsWith(path.toLowerCase()),
    );
    if (!base) throw unavailable();
    attachmentName = url.pathname.slice(base.length);
  } else if (!ctx.github && /^attachment-[^/]+$/i.test(src)) {
    attachmentName = src;
  } else if (
    !ctx.github &&
    src.toLowerCase().startsWith(attachmentBase.toLowerCase())
  ) {
    attachmentName = src.slice(attachmentBase.length).split("?")[0];
  }
  if (attachmentName !== undefined) {
    const names = pathParts(attachmentName);
    if (names.length !== 1) throw unavailable();
    const url = new URL(
      `${attachmentBase}${encodeURIComponent(names[0])}`,
      ctx.root,
    );
    url.searchParams.set("api-version", "7.1");
    return { url, accept: "application/octet-stream" };
  }
  // Resolve repository-relative images against the PR head, never a moving default branch.
  const parts = pathParts(src.split(/[?#]/, 1)[0]);
  const after = commentHead ?? (await fileSource(ctx)).after;
  if (!isGitObjectId(after)) throw unavailable();
  if (ctx.github) {
    const url = githubContentsUrl(ctx.root, parts.join("/"), after);
    return { url, accept: "application/vnd.github.raw+json" };
  }
  const url = itemUrl(ctx.root, `/${parts.join("/")}`, after, false);
  url.searchParams.delete("$format");
  url.searchParams.delete("includeContentMetadata");
  url.searchParams.delete("includeContent");
  return { url, accept: "application/octet-stream" };
}

export async function readDescriptionImage(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  key: unknown,
  lifetime: AbortSignal,
  cache: DescriptionImageCache,
  fresh = false,
) {
  const {
    cacheKey: selection,
    scope,
    commentId,
    hash,
  } = descriptionImageSelection(grant.url, number, key);
  const previous = cache.cached(selection);
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(20_000)]);
  try {
    const {
      pr,
      root,
      head,
      source: findSource,
    } = await cache.sources.read(grant, credentials, number, signal, scope);
    signal.throwIfAborted();
    const src = findSource(hash, commentId);
    if (!src)
      throw new RepositoryError(
        scope === "description"
          ? "This image is no longer in the PR description. Refresh the PR."
          : "This image is no longer in this comment. Refresh the PR.",
      );
    const ctx = {
      ...pullResources(
        repositoryReader(grant, credentials, signal),
        root,
        number,
      ),
      pr,
    };
    const source = await resolveSource(ctx, src, number, grant.url, head);
    const { accept } = source;
    let url = source.url;
    for (let hop = 0; hop < 4; hop++) {
      const result = await cache.read(
        grant.url,
        selection,
        url,
        (etag) =>
          accept
            ? ctx.request(url, etag, accept)
            : publicImage(url, signal, etag),
        signal,
        fresh,
      );
      signal.throwIfAborted();
      if ("preview" in result) return result;
      await result.body?.cancel();
      const next = result.headers.get("location");
      if (accept || ![301, 302, 303, 307, 308].includes(result.status) || !next)
        throw unavailable();
      url = new URL(next, url);
    }
    throw unavailable();
  } catch (error) {
    if (!lifetime.aborted) cache.discard(selection, previous?.tag);
    throw error;
  }
}
