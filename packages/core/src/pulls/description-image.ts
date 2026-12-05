import type { Credentials } from "../contracts/account";
import { boundedBody, githubContentsUrl, itemUrl } from "../diff/file-contents";
import {
  parseRepository,
  type RepositoryGrant,
  validatePullNumber,
} from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { gitlabRawFileUrl } from "../repository/gitlab-urls";
import { isGitObjectId } from "../repository/object-id";
import { isRecord, type PullContext, pullContext } from "./context";
import {
  descriptionImageByteLimit,
  descriptionImageSource,
} from "./description-markdown";
import { fileSource } from "./revision";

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

async function publicImage(url: URL, signal: AbortSignal) {
  for (let hop = 0; hop < 4; hop++) {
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
    const response = await fetch(url, {
      signal,
      redirect: "manual",
      credentials: "omit",
    });
    if (response.ok) return response;
    await response.body?.cancel();
    const next = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !next)
      throw unavailable();
    url = new URL(next, url);
  }
  throw unavailable();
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

async function readSource(
  ctx: PullContext,
  src: string,
  number: number,
  signal: AbortSignal,
  repository: string,
) {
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
      return ctx.request(
        new URL(`uploads/${secret}/${encodeURIComponent(filename)}`, ctx.root),
        undefined,
        "application/octet-stream",
      );
    }
    const { after } = await fileSource(ctx);
    if (!isGitObjectId(after)) throw unavailable();
    return ctx.request(
      gitlabRawFileUrl(ctx.root, parts.join("/"), after),
      undefined,
      "application/octet-stream",
    );
  }
  const attachmentBase = `${ctx.root.pathname}/${number}/attachments/`;
  let attachmentName: string | undefined;
  if (URL.canParse(src)) {
    const url = new URL(src);
    if (ctx.github) return publicImage(url, signal);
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
    return ctx.request(url, undefined, "application/octet-stream");
  }
  // Resolve repository-relative images against the PR head, never a moving default branch.
  const parts = pathParts(src.split(/[?#]/, 1)[0]);
  const { after } = await fileSource(ctx);
  if (!isGitObjectId(after)) throw unavailable();
  if (ctx.github) {
    const url = githubContentsUrl(ctx.root, parts.join("/"), after);
    return ctx.request(url, undefined, "application/vnd.github.raw+json");
  }
  const url = itemUrl(ctx.root, `/${parts.join("/")}`, after, false);
  url.searchParams.delete("$format");
  url.searchParams.delete("includeContentMetadata");
  url.searchParams.delete("includeContent");
  return ctx.request(url, undefined, "application/octet-stream");
}

export async function readDescriptionImage(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  key: unknown,
  lifetime: AbortSignal,
) {
  validatePullNumber(number);
  if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key))
    throw new RepositoryError("Invalid description image selection.");
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(20_000)]);
  const ctx = await pullContext(grant, credentials, number, signal);
  const text = ctx.pr[ctx.github ? "body" : "description"];
  const src = typeof text === "string" && descriptionImageSource(text, key);
  if (!src)
    throw new RepositoryError(
      "This image is no longer in the PR description. Refresh the PR.",
    );
  const body = await boundedBody(
    await readSource(ctx, src, number, signal, grant.url),
    descriptionImageByteLimit,
  );
  signal.throwIfAborted();
  if (!body)
    throw new RepositoryError("This image exceeds the 5 MiB preview limit.");
  const prefix = body.subarray(0, 12);
  const type =
    prefix.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      ? "png"
      : prefix.subarray(0, 3).toString("hex") === "ffd8ff"
        ? "jpeg"
        : ["GIF87a", "GIF89a"].includes(prefix.toString("latin1", 0, 6))
          ? "gif"
          : prefix.toString("latin1", 0, 4) === "RIFF" &&
              prefix.toString("latin1", 8, 12) === "WEBP"
            ? "webp"
            : undefined;
  if (!type)
    throw new RepositoryError(
      "Only PNG, JPEG, GIF and WebP images can be previewed.",
    );
  return `data:image/${type};base64,${body.toString("base64")}`;
}
