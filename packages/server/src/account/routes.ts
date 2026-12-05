import { validateCredentials } from "@workspace/core/contracts";
import {
  authStatus,
  GitHubLogin,
  GitHubLoginError,
} from "@workspace/core/github-login";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import type { Context } from "hono";
import type { ServerApp } from "../app/app";
import { isJsonRequest } from "../http/json";
import type { SessionCookies } from "../sessions/cookies";

export function registerAccountRoutes(
  app: ServerApp,
  {
    currentSession,
    replaceSession,
    removeSession,
    allowsProvider,
  }: SessionCookies,
) {
  function loginError(c: Context, error: unknown) {
    noteHostFailure(error);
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
  app.get("/api/auth", async (c) => {
    const session = currentSession(c);
    c.header("Cache-Control", "no-store");
    return c.json(
      await authStatus(await session?.read(), session?.repositories),
    );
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
    if (!isJsonRequest(c)) return c.text("Expected JSON", 415);
    let credentials: ReturnType<typeof validateCredentials>;
    try {
      credentials = validateCredentials(await c.req.json());
    } catch (error) {
      noteHostFailure(error);
      return c.text("Invalid credential settings", 400);
    }
    if (credentials.mode === "byok" && !allowsProvider(credentials.baseUrl))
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
    removeSession(c);
    return c.body(null, 204);
  });
}
