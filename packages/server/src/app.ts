import {
  type AnalysisEngine,
  type Credentials,
  validateCredentials,
} from "@workspace/core/contracts";
import { GitHubLogin, GitHubLoginError } from "@workspace/core/github-login";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { Sessions } from "./sessions";

export function createApp(
  engine: Pick<AnalysisEngine, "testConnection">,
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
  app.get("/api/auth", async (c) => {
    const credentials = await sessions.get(getCookie(c, cookie))?.read();
    return c.json({ mode: credentials?.mode ?? "signed-out" });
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
    if (session.busy) return c.text("Connection test already running", 409);
    session.busy = true;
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
        session.busy = false;
      }
    });
  });
  return app;
}
