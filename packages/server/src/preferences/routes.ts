import { randomUUID } from "node:crypto";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import { RepositoryError } from "@workspace/core/repositories";
import { guidanceForRepository } from "@workspace/core/workspace-preferences";
import type { Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import type { ServerApp, ServerOptions } from "../app/app";
import { apiCookieOptions } from "../http/cookies";
import { isJsonRequest } from "../http/json";
import type { CurrentSession } from "../sessions/cookies";
import { preferenceSeconds, type Sessions } from "../sessions/sessions";

export function registerPreferenceRoutes(
  app: ServerApp,
  sessions: Sessions,
  currentSession: CurrentSession,
  options: ServerOptions,
) {
  const workspaceKey = (c: Context) =>
    getSignedCookie(c, sessions.preferenceSigningKey, "workspace");
  async function workspacePreferencesFor(c: Context) {
    const key = await workspaceKey(c);
    return key ? sessions.preferences(key) : undefined;
  }
  async function reviewGuidance(c: Context, url: string) {
    return guidanceForRepository(
      (await workspacePreferencesFor(c))?.read(),
      url,
    );
  }
  app.on(["GET", "PUT"], "/api/preferences", async (c) => {
    // Identifies this browser's non-secret preferences only, never a login.
    const key = await workspaceKey(c);
    const setKey = async (id: string) => {
      await setSignedCookie(
        c,
        "workspace",
        id,
        sessions.preferenceSigningKey,
        apiCookieOptions(c, options.origin, preferenceSeconds),
      );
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
    if (!isJsonRequest(c)) return c.text("Expected JSON", 415);
    let update: unknown;
    try {
      update = await c.req.json();
    } catch (error) {
      noteHostFailure(error);
      return c.json({ error: "Invalid workspace preferences." }, 400);
    }
    try {
      const saved = sessions.preferences(key).update(update);
      currentSession(c)?.slots.setLimit(saved.concurrentReviews);
      await setKey(key);
      return c.json(saved);
    } catch (error) {
      noteHostFailure(error);
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  return { reviewGuidance, workspacePreferencesFor };
}

export type ReviewGuidance = ReturnType<
  typeof registerPreferenceRoutes
>["reviewGuidance"];
export type WorkspacePreferencesFor = ReturnType<
  typeof registerPreferenceRoutes
>["workspacePreferencesFor"];
