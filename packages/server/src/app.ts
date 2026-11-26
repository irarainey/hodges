import {
  type AnalysisEngine,
  type Credentials,
  reviewConcurrency,
  validateCredentials,
} from "@workspace/core/contracts";
import {
  readFileChange,
  summariseSelection,
} from "@workspace/core/file-change";
import {
  authStatus,
  GitHubLogin,
  GitHubLoginError,
} from "@workspace/core/github-login";
import { readPullDetails } from "@workspace/core/pull-details";
import { ReviewFormatError } from "@workspace/core/pull-report";
import {
  parseRepository,
  RepositoryError,
  readPullPage,
  validateGrant,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModel,
} from "@workspace/core/repositories";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { Sessions } from "./sessions";

export function createApp(
  engine: Pick<
    AnalysisEngine,
    "testConnection" | "summarisePull" | "summariseFile" | "listReviewModels"
  >,
  options: { origin?: string; byokUrls: string[] },
  sessions = new Sessions(),
) {
  const app = new Hono();
  const cookie = "session";
  function replaceSession(
    c: Context,
    credentials: Credentials | null,
    login?: GitHubLogin,
  ) {
    sessions.remove(getCookie(c, cookie));
    setCookie(c, cookie, sessions.create(credentials, login), {
      httpOnly: true,
      sameSite: "Strict",
      path: "/api",
      maxAge: 3600,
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
  app.get("/api/review-models", async (c) => {
    const session = sessions.get(getCookie(c, cookie));
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json({ error: "Sign in to list review models." }, 401);
    if (session.listingModels)
      return c.json(
        { error: "Already loading review models. Try again shortly." },
        409,
      );
    session.listingModels = true;
    try {
      const signal = AbortSignal.any([
        session.lifetime.signal,
        c.req.raw.signal,
        AbortSignal.timeout(30_000),
      ]);
      const models = await engine.listReviewModels(credentials, signal);
      signal.throwIfAborted();
      return c.json(models);
    } catch {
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
      sessions.get(getCookie(c, cookie))?.repositories.delete(url);
      return c.body(null, 204);
    } catch (error) {
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  app.on(["POST", "GET"], "/api/repositories", async (c) => {
    const session = sessions.get(getCookie(c, cookie));
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json({ error: "Sign in to access repositories." }, 401);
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
        await readPullPage(grant, credentials, 1, session.lifetime.signal);
        session.lifetime.signal.throwIfAborted();
        session.repositories.set(grant.url, grant);
        return c.json(grant.url);
      }
      const { url } = parseRepository(c.req.query("url"));
      const grant = session.repositories.get(url);
      if (!grant)
        return c.json({ error: "Reconnect this repository in Setup." }, 403);
      const number = c.req.query("pull");
      const signal = AbortSignal.any([
        session.lifetime.signal,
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
        );
        signal.throwIfAborted();
        return c.json(change);
      }
      const model = validateReviewModel(c.req.query("model"));
      const length = validateReviewLength(c.req.query("length"));
      if (number !== undefined) {
        const pull = Number(number);
        const details = await readPullDetails(grant, credentials, pull, signal);
        signal.throwIfAborted();
        return c.json(
          session.reviews.restore(url, pull, details, model, length),
        );
      }
      const result = await readPullPage(
        grant,
        credentials,
        validatePage(Number(c.req.query("page"))),
        signal,
        (number, stamp) =>
          session.reviews.rating(url, number, stamp, model, length),
      );
      session.lifetime.signal.throwIfAborted();
      return c.json(result);
    } catch (error) {
      if (session.lifetime.signal.aborted)
        return c.json({ error: "Your session ended. Sign in again." }, 401);
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  app.post("/api/repositories/summary", async (c) => {
    const session = sessions.get(getCookie(c, cookie));
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json({ error: "Sign in to summarise a pull request." }, 401);
    if (session.testingConnection || session.activeReviews >= reviewConcurrency)
      return c.json(
        {
          error: "All review slots are busy. Try again shortly.",
        },
        409,
      );
    session.activeReviews++;
    try {
      const { url } = parseRepository(c.req.query("url"));
      const number = validatePullNumber(Number(c.req.query("pull")));
      const grant = session.repositories.get(url);
      if (!grant)
        return c.json({ error: "Reconnect this repository in Setup." }, 403);
      const path = c.req.query("file");
      const signal = AbortSignal.any([
        session.lifetime.signal,
        c.req.raw.signal,
        AbortSignal.timeout(path === undefined ? 30 * 60_000 : 90_000),
      ]);
      const report = await summariseSelection(
        engine,
        grant,
        credentials,
        number,
        signal,
        path === undefined
          ? undefined
          : { path, fingerprint: c.req.query("fingerprint") },
        session.reviews,
        validateReviewModel(c.req.query("model")),
        validateReviewLength(c.req.query("length")),
      );
      signal.throwIfAborted();
      return c.json(report);
    } catch (error) {
      if (session.lifetime.signal.aborted)
        return c.json({ error: "Your session ended. Sign in again." }, 401);
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      if (error instanceof ReviewFormatError)
        return c.json({ error: error.message }, 502);
      return c.json(
        {
          error:
            "Could not generate a summary and rating. Retry or check your model connection.",
        },
        502,
      );
    } finally {
      session.activeReviews--;
    }
  });
  app.get("/api/auth", async (c) => {
    const credentials = await sessions.get(getCookie(c, cookie))?.read();
    return c.json(await authStatus(credentials));
  });
  app.post("/api/auth/github/start", async (c) => {
    try {
      const login = await GitHubLogin.start();
      replaceSession(c, null, login);
      return c.json(login.challenge);
    } catch (error) {
      return loginError(c, error);
    }
  });
  app.post("/api/auth/github/check", async (c) => {
    const session = sessions.get(getCookie(c, cookie));
    if (!session?.githubLogin)
      return c.json(
        { error: "No GitHub sign-in in progress. Start again." },
        409,
      );
    try {
      const credentials = await session.githubLogin.check();
      if (!credentials) return c.json(false);
      session.lifetime.signal.throwIfAborted();
      await session.write(credentials);
      session.githubLogin = undefined;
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
      return c.text("Provider URL not enabled on this server", 400);
    replaceSession(c, credentials);
    return c.body(null, 204);
  });
  app.delete("/api/auth", (c) => {
    sessions.remove(getCookie(c, cookie));
    deleteCookie(c, cookie, { path: "/api" });
    return c.body(null, 204);
  });
  app.post("/api/connection", async (c) => {
    const session = sessions.get(getCookie(c, cookie));
    const credentials = await session?.read();
    if (!session || !credentials) return c.text("Sign in first", 401);
    if (session.testingConnection || session.activeReviews)
      return c.text("A model request is already running", 409);
    session.testingConnection = true;
    return streamSSE(c, async (stream) => {
      const disconnect = new AbortController();
      stream.onAbort(() => disconnect.abort());
      const signal = AbortSignal.any([
        disconnect.signal,
        session.lifetime.signal,
        AbortSignal.timeout(90000),
      ]);
      let pending = Promise.resolve();
      try {
        await engine.testConnection(
          credentials,
          (text) => {
            pending = pending.then(() =>
              stream.writeSSE({ event: "text", data: JSON.stringify(text) }),
            );
          },
          signal,
        );
        await pending;
        await stream.writeSSE({ event: "done", data: "null" });
      } catch {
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
