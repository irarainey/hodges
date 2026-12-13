import { checkRepositoryConnection } from "@workspace/core/branches";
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
import { readCommitFiles, readOpenPull } from "@workspace/core/pull-details";
import { readPullPage } from "@workspace/core/pull-queue";
import {
  checkExpectedAccess,
  parseRepository,
  RepositoryError,
  validateGrant,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import { openReviewedPull } from "@workspace/core/review-selection";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson, isJsonRequest } from "../http/json";
import type {
  ReviewGuidance,
  WorkspacePreferencesFor,
} from "../preferences/routes";
import type { CurrentSession } from "../sessions/cookies";
import { readRepositoryResponse, repositoryFailure } from "./read-response";

export function registerRepositoryRoutes(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
  reviewGuidance: ReviewGuidance,
  workspacePreferencesFor: WorkspacePreferencesFor,
) {
  app.delete("/api/repositories/cache", async (c) => {
    const session = currentSession(c);
    if (!session || !(await session.read()))
      return c.json({ error: "Sign in to clear local review data." }, 401);
    session.clearReviewData();
    return c.body(null, 204);
  });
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
        checkExpectedAccess(input, session.grant(grant.url));
        await session.connect(grant, async (signal) =>
          checkRepositoryConnection(
            await workspacePreferencesFor(c),
            grant,
            credentials,
            signal,
          ),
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
      if (c.req.query("view") === "commit-files") {
        const files = await readCommitFiles(
          grant,
          credentials,
          validatePullNumber(Number(number)),
          c.req.query("commit"),
          signal,
          session.scope,
        );
        signal.throwIfAborted();
        return compressibleJson(c, files);
      }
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
          if (
            session.descriptionImages.cached(selection.cacheKey)?.tag ===
            clientTag
          ) {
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
      const guidance = await reviewGuidance(c, grant.url);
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
          session.scope,
        );
        signal.throwIfAborted();
        return compressibleJson(c, result);
      }
      if (number !== undefined) {
        const pull = validatePullNumber(Number(number));
        return await readRepositoryResponse(
          c,
          signal,
          session.lifetime.signal,
          (signal, onDescription) =>
            openReviewedPull(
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
              onDescription,
            ),
        );
      }
      const page = validatePage(Number(c.req.query("page")));
      return await readRepositoryResponse(
        c,
        signal,
        session.lifetime.signal,
        (signal, onPreview) =>
          readPullPage(grant, credentials, page, {
            signal,
            rating,
            cache: session.scope,
            onPreview,
          }),
      );
    } catch (error) {
      noteHostFailure(error);
      const failure = repositoryFailure(error, session.lifetime.signal);
      if (failure) return c.json(failure.body, failure.status);
      throw error;
    }
  });
}
