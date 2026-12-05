import {
  checkDescriptionImage,
  isDescriptionPreviewTag,
} from "@workspace/core/description-markdown";
import { DescriptionPreviewStore } from "@workspace/core/description-preview-store";
import { RepositoryLifetimes } from "@workspace/core/repositories";

export class HttpDescriptionImages {
  private readonly copies = new DescriptionPreviewStore<{
    repository: string;
    tag: string;
    preview: string;
  }>();
  private readonly lifetimes = new RepositoryLifetimes();

  constructor(
    private readonly request: (
      path: string,
      init: RequestInit,
    ) => Promise<Response>,
  ) {}

  clear(repository?: string) {
    if (repository === undefined) this.lifetimes.clear();
    else this.lifetimes.revoke(repository);
    this.copies.clear(repository);
  }

  async read(
    repository: string,
    number: number,
    image: string,
    lifetime: AbortSignal,
    fresh = false,
    onCached?: (preview: string) => void,
  ) {
    const signal = this.lifetimes.signal(repository, lifetime);
    signal.throwIfAborted();
    const query = new URLSearchParams({
      url: repository,
      pull: String(number),
      image,
    });
    const key = query.toString();
    if (fresh) {
      this.copies.delete(key);
      query.set("fresh", "true");
    }
    const hit = this.copies.get(key);
    const request = (cachedFirst: boolean) =>
      this.request(
        `repositories?${query}${cachedFirst ? "&preview=cached-first" : ""}`,
        {
          cache: "no-store",
          signal,
          ...(hit && { headers: { "If-None-Match": hit.tag } }),
        },
      );
    try {
      let response = await request(!!(hit && onCached));
      signal.throwIfAborted();
      if (response.status === 204) {
        if (!hit || !onCached || response.headers.get("ETag") !== hit.tag)
          throw new Error("Invalid description image confirmation.");
        if (this.copies.get(key) === hit) onCached(hit.preview);
        signal.throwIfAborted();
        response = await request(false);
      }
      signal.throwIfAborted();
      const tag = response.headers.get("ETag");
      if (response.status === 304) {
        if (!hit || tag !== hit.tag) {
          throw new Error("Invalid description image confirmation.");
        }
        if (this.copies.get(key) === hit) this.copies.set(key, hit);
        return hit.preview;
      }
      const preview = checkDescriptionImage(await response.json());
      signal.throwIfAborted();
      this.copies.delete(key);
      if (isDescriptionPreviewTag(tag))
        this.copies.set(key, { repository, tag, preview });
      return preview;
    } catch (error) {
      if (!signal.aborted && this.copies.get(key) === hit)
        this.copies.delete(key);
      throw error;
    }
  }
}
