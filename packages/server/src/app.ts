import { randomUUID } from "node:crypto";
import { failureOutcome } from "@workspace/core/activity-log";
import {
  type AnalysisEngine,
  type ChatDelta,
  type ReviewProgress,
  reviewConcurrency,
  validateCredentials,
} from "@workspace/core/contracts";
import { readFileChange } from "@workspace/core/file-change";
import {
  authStatus,
  GitHubLogin,
  GitHubLoginError,
} from "@workspace/core/github-login";
import { readOpenPull } from "@workspace/core/pull-details";
import { readPullPage } from "@workspace/core/pull-queue";
import { ReviewError } from "@workspace/core/pull-report";
import {
  chatRequestTimeoutMs,
  parseRepository,
  RepositoryAccessError,
  RepositoryError,
  type RepositoryGrant,
  reviewRequestTimeout,
  StaleFileDiffError,
  validateGrant,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import {
  hostModelSlots,
  validatedConcurrency,
} from "@workspace/core/review-scheduler";
import {
  openReviewedPull,
  summariseSelection,
} from "@workspace/core/review-selection";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  deleteCookie,
  getCookie,
  getSignedCookie,
  setCookie,
  setSignedCookie,
} from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { type ActivityEnv, activityStream, logRequest } from "./activity";
import { compressibleJson } from "./compression";
import type { SavedCredentials } from "./session-storage";
import { preferenceSeconds, Sessions, sessionSeconds } from "./sessions";

export function createApp(
  engine: Pick<
    AnalysisEngine,
    "testConnection" | "summarisePull" | "summariseFile" | "listReviewModels"
  > &
    Partial<
      Pick<
        AnalysisEngine,
        "answerReview" | "checkDescription" | "combineFileSummaries"
      >
    >,
  options: { origin?: string; byokUrls: string[] },
  sessions = new Sessions(),
) {
  const app = new Hono<ActivityEnv>();
  // Hono's default handler logs the raw exception and stack.
  app.onError((error, c) =>
    error instanceof HTTPException
      ? error.getResponse()
      : c.text("Internal Server Error", 500),
  );
  app.use("/api/*", logRequest);
  const cookie = "session";
  let outstandingReviews = 0;
  type Session = NonNullable<ReturnType<Sessions["get"]>>;
  const reviewBusy = (session: Session) =>
    session.testingConnection ||
    session.activeReviews >= reviewConcurrency ||
    outstandingReviews >= 2 * reviewConcurrency;
  async function reviewJob<T>(session: Session, run: () => Promise<T>) {
    session.activeReviews++;
    outstandingReviews++;
    try {
      return await run();
    } finally {
      session.activeReviews--;
      outstandingReviews--;
    }
  }
  function currentSession(c: Context) {
    const key = getCookie(c, cookie);
    const session = sessions.get(key);
    // A deployment may have tightened its provider allowlist since sign-in.
    if (session?.byokUrl && !options.byokUrls.includes(session.byokUrl)) {
      sessions.remove(key);
      return;
    }
    return session;
  }
  function replaceSession(
    c: Context,
    credentials: SavedCredentials | null,
    login?: Promise<GitHubLogin>,
    repositories?: Iterable<RepositoryGrant>,
  ) {
    const key = sessions.create(credentials, login, repositories);
    sessions.remove(getCookie(c, cookie));
    setCookie(c, cookie, key, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/api",
      maxAge: sessionSeconds,
      secure: (options.origin ?? c.req.url).startsWith("https:"),
    });
  }
  function loginError(c: Context, error: unknown) {
    return c.json(
      {
        error:
          error instanceof GitHubLoginError
            ? error.message
            : "Could not contact GitHub. Try again.",
      },
      400,
    );
  }
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (c.req.method !== "GET") {
      const origin = c.req.header("Origin");
      if (
        (origin && origin !== (options.origin ?? new URL(c.req.url).origin)) ||
        c.req.header("Sec-Fetch-Site") === "cross-site"
      )
        return c.text("Origin not allowed", 403);
    }
    await next();
  });
  app.use("/api/auth", bodyLimit({ maxSize: 32000 }));
  app.use("/api/repositories", bodyLimit({ maxSize: 16000 }));
  app.use("/api/repositories/chat", bodyLimit({ maxSize: 32 * 1024 }));
  app.use("/api/preferences", bodyLimit({ maxSize: 1024 * 1024 }));
  const workspaceKey = (c: Context) =>
    getSignedCookie(c, sessions.preferenceSigningKey, "workspace");
  async function reviewGuidance(c: Context) {
    const key = await workspaceKey(c);
    return key ? sessions.preferences(key).read()?.reviewGuidance : undefined;
  }
  app.on(["GET", "PUT"], "/api/preferences", async (c) => {
    // Identifies this browser's non-secret preferences only, never a login.
    const key = await workspaceKey(c);
    const setKey = async (id: string) => {
      await setSignedCookie(c, "workspace", id, sessions.preferenceSigningKey, {
        httpOnly: true,
        sameSite: "Strict",
        path: "/api",
        maxAge: preferenceSeconds,
        secure: (options.origin ?? c.req.url).startsWith("https:"),
      });
      // Remove the old, narrower cookie so it cannot shadow this one.
      if (key) deleteCookie(c, "workspace", { path: "/api/preferences" });
    };
    if (c.req.method === "GET") {
      await setKey(key || randomUUID());
      const saved = key ? sessions.preferences(key).read(true) : null;
      if (saved) currentSession(c)?.slots.setLimit(saved.concurrentReviews);
      return c.json(saved);
    }
    if (!key)
      return c.json(
        { error: "Enable cookies and reload to save workspace preferences." },
        400,
      );
    if (c.req.header("Content-Type")?.split(";")[0] !== "application/json")
      return c.text("Expected JSON", 415);
    let update: unknown;
    try {
      update = await c.req.json();
    } catch {
      return c.json({ error: "Invalid workspace preferences." }, 400);
    }
    try {
      const saved = sessions.preferences(key).update(update);
      currentSession(c)?.slots.setLimit(saved.concurrentReviews);
      await setKey(key);
      return c.json(saved);
    } catch (error) {
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  app.put("/api/review-concurrency", (c) => {
    const session = currentSession(c);
    if (!session)
      return c.json({ error: "Sign in to change active review limits." }, 401);
    try {
      session.slots.setLimit(
        validatedConcurrency(Number(c.req.query("limit"))),
      );
    } catch (error) {
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
    return c.body(null, 204);
  });
  app.get("/api/review-models", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json({ error: "Sign in to list review models." }, 401);
    if (session.listingModels)
      return c.json(
        { error: "Already loading review models. Try again shortly." },
        409,
      );
    session.listingModels = true;
    const signal = AbortSignal.any([
      session.lifetime.signal,
      c.req.raw.signal,
      AbortSignal.timeout(30_000),
    ]);
    try {
      const models = await hostModelSlots.run(signal, () =>
        engine.listReviewModels(credentials, signal),
      );
      signal.throwIfAborted();
      return compressibleJson(c, models);
    } catch (error) {
      c.var.finish(failureOutcome(error, signal), 502, error);
      return c.json(
        {
          error:
            "Could not load review models. Check your connection and try again.",
        },
        502,
      );
    } finally {
      session.listingModels = false;
    }
  });
  app.delete("/api/repositories", (c) => {
    try {
      const { url } = parseRepository(c.req.query("url"));
      currentSession(c)?.forget(url);
      return c.body(null, 204);
    } catch (error) {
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
        if (c.req.header("Content-Type")?.split(";")[0] !== "application/json")
          return c.text("Expected JSON", 415);
        let input: unknown;
        try {
          input = await c.req.json();
        } catch {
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
      const path = c.req.query("file");
      if (path !== undefined) {
        const change = await readFileChange(
          grant,
          credentials,
          Number(number),
          path,
          signal,
          session.scope,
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
      if (session.lifetime.signal.aborted)
        return c.json(
          { error: "Your session ended. Sign in again.", reconnect: true },
          401,
        );
      if (error instanceof RepositoryAccessError)
        return c.json({ error: error.message, reconnect: true }, 400);
      if (error instanceof StaleFileDiffError)
        return c.json({ error: error.message }, 412);
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  app.post("/api/repositories/chat", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json(
        { error: "Sign in to open review chat.", reconnect: true },
        401,
      );
    if (c.req.header("Content-Type")?.split(";")[0] !== "application/json")
      return c.text("Expected JSON", 415);
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return c.json({ error: "Invalid review chat request." }, 400);
    }
    const failure = (error: unknown) => {
      if (session.lifetime.signal.aborted)
        return {
          error: "Your session ended. Sign in again.",
          reconnect: true,
          status: 401 as const,
        };
      if (error instanceof RepositoryError)
        return {
          error: error.message,
          ...(error instanceof RepositoryAccessError && { reconnect: true }),
          status: 400 as const,
        };
      return {
        error:
          error instanceof ReviewError
            ? error.message
            : "Could not load review chat. Check your connection and try again.",
        status: 502 as const,
      };
    };
    try {
      const { url } = parseRepository(c.req.query("url"));
      const number = validatePullNumber(Number(c.req.query("pull")));
      const grant = session.grant(url);
      if (!grant)
        return c.json(
          { error: "Reconnect this repository in Setup.", reconnect: true },
          403,
        );
      const disconnect = new AbortController();
      const ask =
        input &&
        typeof input === "object" &&
        "action" in input &&
        input.action === "ask";
      const signal = AbortSignal.any([
        session.sources.signal(url, session.lifetime.signal),
        c.req.raw.signal,
        disconnect.signal,
        AbortSignal.timeout(ask ? chatRequestTimeoutMs : 90_000),
      ]);
      if (ask && reviewBusy(session))
        return c.json(
          { error: "All review slots are busy. Try again shortly." },
          409,
        );
      const guidance = ask ? await reviewGuidance(c) : undefined;
      const run = (onText?: (delta: ChatDelta) => void) =>
        session.chats.request(
          engine,
          {
            grant,
            credentials,
            number,
            signal,
            slots: session.slots,
            guidance,
          },
          input,
          onText,
        );
      c.header("Vary", "Accept", { append: true });
      if (ask && c.req.header("Accept") === "text/event-stream")
        return activityStream(c, async (stream) => {
          stream.onAbort(() => disconnect.abort());
          let pending = Promise.resolve();
          try {
            const result = await reviewJob(session, () =>
              run((delta) => {
                pending = pending.then(async () => {
                  if (!signal.aborted)
                    await stream.writeSSE({
                      event: delta === null ? "retry" : "text",
                      data: JSON.stringify(delta),
                    });
                });
              }),
            );
            await pending;
            signal.throwIfAborted();
            await stream.writeSSE({
              event: "done",
              data: JSON.stringify(result),
            });
          } catch (error) {
            c.var.finish(failureOutcome(error, signal), undefined, error);
            await pending;
            if (!stream.aborted)
              await stream.writeSSE({
                event: "error",
                data: JSON.stringify(failure(error).error),
              });
          }
        });
      const result = await (ask ? reviewJob(session, run) : run());
      signal.throwIfAborted();
      return compressibleJson(c, result);
    } catch (error) {
      const { status, ...body } = failure(error);
      return c.json(body, status);
    }
  });
  app.post("/api/repositories/summary", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json({ error: "Sign in to review a pull request." }, 401);
    if (reviewBusy(session))
      return c.json(
        {
          error: "All review slots are busy. Try again shortly.",
        },
        409,
      );
    function failure(error: unknown) {
      if (session?.lifetime.signal.aborted)
        return {
          message: "Your session ended. Sign in again.",
          status: 401 as const,
        };
      if (error instanceof StaleFileDiffError)
        return { message: error.message, status: 412 as const };
      if (error instanceof RepositoryError)
        return { message: error.message, status: 400 as const };
      return {
        message:
          error instanceof ReviewError
            ? error.message
            : "Could not generate the review. Retry or check your account connection.",
        status: 502 as const,
      };
    }
    try {
      const { url } = parseRepository(c.req.query("url"));
      const number = validatePullNumber(Number(c.req.query("pull")));
      const grant = session.grant(url);
      if (!grant)
        return c.json({ error: "Reconnect this repository in Setup." }, 403);
      const path = c.req.query("file");
      const rawLimit = c.req.query("concurrency");
      const concurrency =
        rawLimit === undefined
          ? undefined
          : validatedConcurrency(Number(rawLimit));
      const model = validateReviewModelProfile(c.req.query("model"));
      const length = validateReviewLength(c.req.query("length"));
      const snapshot = c.req.query("snapshot");
      const guidance = await reviewGuidance(c);
      const disconnect = new AbortController();
      const signal = AbortSignal.any([
        session.sources.signal(url, session.lifetime.signal),
        c.req.raw.signal,
        disconnect.signal,
        AbortSignal.timeout(reviewRequestTimeout(model, path !== undefined)),
      ]);
      const run = (progress?: (event: ReviewProgress) => Promise<void>) =>
        reviewJob(session, async () => {
          const report = await summariseSelection(engine, {
            grant,
            credentials,
            number,
            signal,
            selection:
              path === undefined
                ? undefined
                : { path, fingerprint: c.req.query("fingerprint") },
            commit: c.req.query("commit"),
            cache: session.reviews,
            chats: engine.answerReview ? session.chats : undefined,
            guidance,
            model,
            length,
            execution: {
              progress,
              prepared: session.prepared,
              snapshot,
              fresh: c.req.query("fresh") === "true",
              resumeDescription: c.req.query("resumeDescription"),
              concurrency,
              slots: session.slots,
            },
          });
          signal.throwIfAborted();
          return report;
        });
      c.header("Vary", "Accept", { append: true });
      if (c.req.header("Accept") === "text/event-stream")
        return activityStream(c, async (stream) => {
          stream.onAbort(() => disconnect.abort());
          try {
            const result = await run((event) =>
              stream.writeSSE({
                event: "progress",
                data: JSON.stringify(event),
              }),
            );
            await stream.writeSSE({
              event: "done",
              data: JSON.stringify(result),
            });
          } catch (error) {
            c.var.finish(failureOutcome(error, signal), undefined, error);
            if (!stream.aborted) {
              const { message, status } = failure(error);
              await stream.writeSSE({
                event: "error",
                data: JSON.stringify(
                  status === 412
                    ? { staleFileDiff: true, error: message }
                    : message,
                ),
              });
            }
          }
        });
      return compressibleJson(c, await run());
    } catch (error) {
      const { message, status } = failure(error);
      return c.json({ error: message }, status);
    }
  });
  app.get("/api/auth", async (c) => {
    const credentials = await currentSession(c)?.read();
    return c.json(await authStatus(credentials));
  });
  app.post("/api/auth/github/start", async (c) => {
    const session = currentSession(c);
    const attempt = GitHubLogin.start();
    if (session) session.githubLogin = attempt;
    try {
      const login = await attempt;
      if (session) {
        session.lifetime.signal.throwIfAborted();
        if (session.githubLogin !== attempt)
          throw new GitHubLoginError("This sign-in code is no longer current.");
      } else replaceSession(c, null, attempt);
      c.header("Cache-Control", "no-store");
      return c.json(login.challenge);
    } catch (error) {
      if (session?.githubLogin === attempt) session.githubLogin = undefined;
      return loginError(c, error);
    }
  });
  app.delete("/api/auth/github", (c) => {
    const session = currentSession(c);
    if (session) session.githubLogin = undefined;
    return c.body(null, 204);
  });
  app.post("/api/auth/github/check", async (c) => {
    const session = currentSession(c);
    if (!session?.githubLogin)
      return c.json(
        { error: "No GitHub sign-in in progress. Start again." },
        409,
      );
    try {
      const attempt = session.githubLogin;
      const issued = await (await attempt).check();
      if (!issued) {
        c.var.finish("pending", 200);
        return c.json(false);
      }
      const previous = await session.read();
      session.lifetime.signal.throwIfAborted();
      if (attempt !== session.githubLogin)
        throw new GitHubLoginError("This sign-in code is no longer current.");
      session.githubLogin = undefined;
      if (previous) {
        replaceSession(
          c,
          issued,
          undefined,
          previous.mode === "github" ? session.repositories : undefined,
        );
      } else await session.write(issued);
      return c.json(true);
    } catch (error) {
      return loginError(c, error);
    }
  });
  app.put("/api/auth", async (c) => {
    if (c.req.header("Content-Type")?.split(";")[0] !== "application/json")
      return c.text("Expected JSON", 415);
    let credentials: ReturnType<typeof validateCredentials>;
    try {
      credentials = validateCredentials(await c.req.json());
    } catch {
      return c.text("Invalid credential settings", 400);
    }
    if (
      credentials.mode === "byok" &&
      !options.byokUrls.includes(credentials.baseUrl)
    )
      return c.json(
        {
          error:
            "This server doesn’t allow that provider URL. Use an approved URL or ask your administrator to enable it.",
        },
        400,
      );
    replaceSession(c, credentials);
    return c.body(null, 204);
  });
  app.delete("/api/auth", (c) => {
    sessions.remove(getCookie(c, cookie));
    deleteCookie(c, cookie, { path: "/api" });
    return c.body(null, 204);
  });
  app.post("/api/connection", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials) return c.text("Sign in first", 401);
    if (session.testingConnection || session.activeReviews)
      return c.text("A model request is already running", 409);
    session.testingConnection = true;
    return activityStream(c, async (stream) => {
      const disconnect = new AbortController();
      stream.onAbort(() => disconnect.abort());
      const signal = AbortSignal.any([
        disconnect.signal,
        session.lifetime.signal,
        AbortSignal.timeout(90000),
      ]);
      let pending = Promise.resolve();
      try {
        await hostModelSlots.run(signal, () =>
          engine.testConnection(
            credentials,
            (text) => {
              pending = pending.then(() =>
                stream.writeSSE({ event: "text", data: JSON.stringify(text) }),
              );
            },
            signal,
          ),
        );
        await pending;
        signal.throwIfAborted();
        await stream.writeSSE({ event: "done", data: "null" });
      } catch (error) {
        c.var.finish(failureOutcome(error, signal), undefined, error);
        if (!stream.aborted)
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify(
              "Connection test failed. Check your credentials and model.",
            ),
          });
      } finally {
        session.testingConnection = false;
      }
    });
  });
  return app;
}
