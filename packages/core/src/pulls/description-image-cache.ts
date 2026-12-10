import { createHash, randomUUID } from "node:crypto";
import { boundedBody } from "../diff/file-contents";
import { validatePullNumber } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { confirmsEntityTag, isEntityTag } from "../repository/reader";
import { descriptionImageByteLimit } from "./description-markdown";
import { DescriptionPreviewStore } from "./description-preview-store";
import { LiveImageSources } from "./live-image-sources";

async function rasterPreview(response: Response, signal: AbortSignal) {
  const body = await boundedBody(response, descriptionImageByteLimit);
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

export function descriptionImageSelection(
  repository: string,
  number: number,
  image: unknown,
) {
  validatePullNumber(number);
  const match =
    typeof image === "string" &&
    /^(?:(file|discussion)\/([a-zA-Z0-9:_-]{1,128})\/)?([0-9a-f]{64})$/.exec(
      image,
    );
  if (!match) throw new RepositoryError("Invalid image selection.");
  const [, scope, commentId, hash] = match;
  return {
    scope: scope === "file" || scope === "discussion" ? scope : "description",
    commentId,
    hash,
    cacheKey: JSON.stringify([repository, number, image]),
  } as const;
}

export class DescriptionImageCache {
  readonly sources = new LiveImageSources();
  private readonly entries = new DescriptionPreviewStore<{
    repository: string;
    etag: string;
    preview: string;
    tag: string;
    resource: string;
  }>();

  clear(repository?: string) {
    this.sources.clear(repository);
    this.entries.clear(repository);
  }

  cached(selection: string) {
    const hit = this.entries.get(selection);
    if (hit) return { preview: hit.preview, tag: hit.tag };
  }

  discard(selection: string, tag: string | undefined) {
    if (tag && this.entries.get(selection)?.tag === tag)
      this.entries.delete(selection);
  }

  async read(
    repository: string,
    key: string,
    url: URL,
    request: (etag?: string) => Promise<Response>,
    signal: AbortSignal,
    fresh = false,
  ): Promise<{ preview: string; tag?: string } | Response> {
    // Include the pinned ref or exact signed destination, but don't retain signed URLs.
    const resource = createHash("sha256").update(url.href).digest("hex");
    if (fresh) this.entries.delete(key);
    const previous = this.entries.get(key);
    const hit = previous?.resource === resource ? previous : undefined;
    let response = await request(hit?.etag);
    signal.throwIfAborted();
    if (hit && response.status === 304) {
      if (confirmsEntityTag(response, hit.etag)) {
        if (this.entries.get(key) === hit) {
          if (noStore(response)) this.entries.delete(key);
          else this.entries.set(key, hit);
        }
        return {
          preview: hit.preview,
          tag: this.entries.get(key) === hit ? hit.tag : undefined,
        };
      }
      response = await request();
      signal.throwIfAborted();
    }
    // The caller handles redirects, checking each new destination before the next request.
    if (!response.ok) return response;
    const preview = await rasterPreview(response, signal);
    signal.throwIfAborted();
    this.entries.delete(key);
    const etag = response.headers.get("etag");
    if (response.status === 200 && isEntityTag(etag) && !noStore(response)) {
      // The browser validates this host entry, never a provider ETag or signed URL.
      const tag = `W/"${randomUUID()}"`;
      this.entries.set(key, { repository, etag, preview, tag, resource });
      return { preview, tag };
    }
    return { preview };
  }
}

function noStore(response: Response) {
  return /(?:^|,)\s*no-store\s*(?:,|$)/i.test(
    response.headers.get("cache-control") ?? "",
  );
}
