import { isInlineCommentRevision } from "@workspace/core/contracts";
import {
  descriptionImageSelection,
  readDescriptionImage,
} from "@workspace/core/description-image";
import { readFileChange } from "@workspace/core/file-change";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import { readOpenPull } from "@workspace/core/pull-details";
import { readPullPage } from "@workspace/core/pull-queue";
import {
  PullDetailError,
  parseRepository,
  RepositoryAccessError,
  RepositoryError,
  StaleFileDiffError,
  validateGrant,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import { openReviewedPull } from "@workspace/core/review-selection";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson, isJsonRequest } from "../http/json";
import type { ReviewGuidance } from "../preferences/routes";
import type { CurrentSession } from "../sessions/cookies";

export function registerRepositoryRoutes(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
  reviewGuidance: ReviewGuidance,
) {
  app.delete("/api/repositories", (c) => {
    try {
      const { url } = parseRepository(c.req.query("url"));
      currentSession(c)?.forget(url);
      return c.body(null, 204);
    } catch (error) {
      noteHostFailure(error);
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  app.on(["POST", "GET"], "/api/repositories", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json(
        { error: "Sign in to access repositories.", reconnect: true },
        401,
      );
    try {
      if (c.req.method === "POST") {
        if (!isJsonRequest(c)) return c.text("Expected JSON", 415);
        let input: unknown;
        try {
          input = await c.req.json();
        } catch (error) {
          noteHostFailure(error);
          return c.json({ error: "Invalid repository settings." }, 400);
        }
        const grant = validateGrant(input);
        await session.connect(grant, (signal) =>
          readPullPage(grant, credentials, 1, { signal, compare: false }),
        );
        return c.json(grant.url);
      }
      const { url } = parseRepository(c.req.query("url"));
      const grant = session.grant(url);
      if (!grant)
        return c.json(
          { error: "Reconnect this repository in Setup.", reconnect: true },
          403,
        );
      const number = c.req.query("pull");
      const signal = AbortSignal.any([
        session.sources.signal(url, session.lifetime.signal),
        c.req.raw.signal,
      ]);
      if (c.req.query("view") === "inline-comments") {
        const revision = c.req.query("revision");
        if (!isInlineCommentRevision(revision))
          throw new RepositoryError("Invalid inline comment revision.");
        const comments = await readInlineComments(
          grant,
          credentials,
          validatePullNumber(Number(number)),
          revision,
          signal,
        );
        signal.throwIfAborted();
        return compressibleJson(c, comments);
      }
      if (c.req.query("view") === "pull-comments") {
        const comments = await readPullComments(
          grant,
          credentials,
          validatePullNumber(Number(number)),
          signal,
        );
        signal.throwIfAborted();
        return compressibleJson(c, comments);
      }
      const path = c.req.query("file");
      const image = c.req.query("image");
      if (image !== undefined) {
        const fresh = c.req.query("fresh");
        if (fresh !== undefined && fresh !== "true")
          throw new RepositoryError("Invalid description image request.");
        const clientTag = c.req.header("If-None-Match");
        if (!fresh && clientTag && c.req.query("preview") === "cached-first") {
          const selection = descriptionImageSelection(
            url,
            Number(number),
            image,
          );
          if (session.descriptionImages.cached(selection)?.tag === clientTag) {
            signal.throwIfAborted();
            c.header("ETag", clientTag);
            return c.body(null, 204);
          }
        }
        const result = await readDescriptionImage(
          grant,
          credentials,
          Number(number),
          image,
          signal,
          session.descriptionImages,
          fresh === "true",
        );
        signal.throwIfAborted();
        c.header("Cache-Control", "no-store");
        if (result.tag) {
          c.header("ETag", result.tag);
          if (!fresh && clientTag === result.tag) {
            c.header("Vary", "Accept-Encoding");
            return c.body(null, 304);
          }
        }
        return compressibleJson(c, result.preview);
      }
      if (path !== undefined) {
        const change = await readFileChange(
          grant,
          credentials,
          Number(number),
          path,
          signal,
          session.scope,
          session.prepared.azurePreviews,
        );
        signal.throwIfAborted();
        return compressibleJson(c, change);
      }
      const model = validateReviewModelProfile(c.req.query("model"));
      const length = validateReviewLength(c.req.query("length"));
      const guidance = await reviewGuidance(c);
      const rating = (number: number, stamp?: string) =>
        session.reviews.displayRating(
          url,
          number,
          stamp,
          model,
          length,
          guidance,
        );
      if (c.req.query("view") === "status") {
        const result = await readOpenPull(
          grant,
          credentials,
          Number(number),
          signal,
          rating,
        );
        signal.throwIfAborted();
        return compressibleJson(c, result);
      }
      if (number !== undefined) {
        const pull = Number(number);
        const details = await openReviewedPull(
          session.prepared,
          session.reviews,
          {
            grant,
            credentials,
            number: pull,
            signal,
            model,
            length,
            guidance,
            chats: engine.answerReview ? session.chats : undefined,
          },
        );
        signal.throwIfAborted();
        return compressibleJson(c, details);
      }
      const result = await readPullPage(
        grant,
        credentials,
        validatePage(Number(c.req.query("page"))),
        { signal, rating, cache: session.scope },
      );
      signal.throwIfAborted();
      return compressibleJson(c, result);
    } catch (error) {
      noteHostFailure(error);
      if (session.lifetime.signal.aborted)
        return c.json(
          { error: "Your session ended. Sign in again.", reconnect: true },
          401,
        );
      if (error instanceof RepositoryAccessError)
        return c.json({ error: error.message, reconnect: true }, 400);
      if (error instanceof StaleFileDiffError)
        return c.json({ error: error.message }, 412);
      if (error instanceof PullDetailError)
        return c.json(
          { error: error.message, code: PullDetailError.code },
          400,
        );
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
}
