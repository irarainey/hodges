import { isInlineCommentRevision } from "@workspace/core/contracts";
import {
  descriptionImageSelection,
  readDescriptionImage,
} from "@workspace/core/description-image";
import { isDescriptionPreviewTag } from "@workspace/core/description-markdown";
import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import { readCommitFiles } from "@workspace/core/pull-details";
import {
  RepositoryError,
  validatePullNumber,
} from "@workspace/core/repositories";
import type { CacheScope } from "@workspace/core/sqlite-store";
import { channels } from "../ipc/channels";
import {
  type DesktopRequests,
  type RegisterRepositoryHandler,
  withDisplayRead,
} from "../ipc/requests";
import type { RepositorySession } from "./session";

export function registerDisplayReads(
  handleRepository: RegisterRepositoryHandler,
  { savedRepository, descriptionImages }: RepositorySession,
  requests: DesktopRequests,
  store?: CacheScope,
) {
  async function read<T>(
    input: object,
    load: (
      repository: Awaited<ReturnType<typeof savedRepository>>,
      number: number,
    ) => Promise<T>,
  ) {
    if (!("id" in input) || !("number" in input))
      throw new RepositoryError("Invalid repository display request.");
    const number = validatePullNumber(input.number);
    return withDisplayRead(requests, input.id, async (cancel) => {
      const repository = await savedRepository(input);
      const signal = AbortSignal.any([repository.signal, cancel]);
      signal.throwIfAborted();
      const result = await load({ ...repository, signal }, number);
      signal.throwIfAborted();
      return result;
    });
  }
  handleRepository(
    channels.getDescriptionImage,
    "Could not load the description image.",
    async (input) => {
      if (!input || typeof input !== "object" || !("key" in input))
        throw new RepositoryError("Invalid description image request.");
      const fresh = "fresh" in input ? input.fresh : undefined;
      if (fresh !== undefined && typeof fresh !== "boolean")
        throw new RepositoryError("Invalid description image request.");
      const cache = "cache" in input ? input.cache : undefined;
      if (
        cache !== undefined &&
        cache !== "cached-first" &&
        (!cache ||
          typeof cache !== "object" ||
          !("tag" in cache) ||
          !isDescriptionPreviewTag(cache.tag))
      )
        throw new RepositoryError("Invalid description image request.");
      return read(input, async ({ grant, credentials, signal }, number) => {
        if (!fresh && cache === "cached-first") {
          const hit = descriptionImages.cached(
            descriptionImageSelection(grant.url, number, input.key),
          );
          if (hit) return { cached: hit.preview, tag: hit.tag };
        }
        const image = await readDescriptionImage(
          grant,
          credentials,
          number,
          input.key,
          signal,
          descriptionImages,
          fresh,
        );
        return !fresh &&
          cache &&
          typeof cache === "object" &&
          image.tag === cache.tag
          ? null
          : image.preview;
      });
    },
  );
  handleRepository(
    channels.getCommitFiles,
    "Could not load the commit file list.",
    async (input) => {
      if (!input || typeof input !== "object" || !("commit" in input))
        throw new RepositoryError("Invalid commit file list request.");
      return read(input, ({ grant, credentials, signal }, number) =>
        readCommitFiles(
          grant,
          credentials,
          number,
          input.commit,
          signal,
          store,
        ),
      );
    },
  );
  handleRepository(
    channels.getPullComments,
    "Could not load PR comments.",
    async (input) => {
      if (!input || typeof input !== "object")
        throw new RepositoryError("Invalid PR comment request.");
      return read(input, ({ grant, credentials, signal }, number) =>
        readPullComments(grant, credentials, number, signal),
      );
    },
  );
  handleRepository(
    channels.getInlineComments,
    "Could not load inline comments.",
    async (input) => {
      if (!input || typeof input !== "object" || !("revision" in input))
        throw new RepositoryError("Invalid inline comment request.");
      const { revision } = input;
      if (!isInlineCommentRevision(revision))
        throw new RepositoryError("Invalid inline comment revision.");
      return read(input, ({ grant, credentials, signal }, number) =>
        readInlineComments(grant, credentials, number, revision, signal),
      );
    },
  );
}
