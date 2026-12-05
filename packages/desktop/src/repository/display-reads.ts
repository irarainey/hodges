import { isInlineCommentRevision } from "@workspace/core/contracts";
import { readDescriptionImage } from "@workspace/core/description-image";
import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import {
  RepositoryError,
  validatePullNumber,
} from "@workspace/core/repositories";
import { channels } from "../ipc/channels";
import {
  type DesktopRequests,
  isRequestId,
  type RegisterRepositoryHandler,
} from "../ipc/requests";
import type { RepositorySession } from "./session";

export function registerDisplayReads(
  handleRepository: RegisterRepositoryHandler,
  { savedRepository, descriptionImages }: RepositorySession,
  requests: DesktopRequests,
) {
  requests.displayReads ??= new Map();
  const reads = requests.displayReads;
  async function read<T>(
    input: object,
    load: (
      repository: Awaited<ReturnType<typeof savedRepository>>,
      number: number,
    ) => Promise<T>,
  ) {
    if (!("id" in input) || !isRequestId(input.id) || !("number" in input))
      throw new RepositoryError("Invalid repository display request.");
    const number = validatePullNumber(input.number);
    if (reads.has(input.id))
      throw new RepositoryError("Duplicate repository display request.");
    const controller = new AbortController();
    reads.set(input.id, controller);
    try {
      const repository = await savedRepository(input);
      const signal = AbortSignal.any([repository.signal, controller.signal]);
      signal.throwIfAborted();
      const result = await load({ ...repository, signal }, number);
      signal.throwIfAborted();
      return result;
    } finally {
      reads.delete(input.id);
    }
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
      return read(input, async ({ grant, credentials, signal }, number) => {
        const image = await readDescriptionImage(
          grant,
          credentials,
          number,
          input.key,
          signal,
          descriptionImages,
          fresh,
        );
        return image.preview;
      });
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
