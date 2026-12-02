import type { GitHubLogin } from "@workspace/core/github-login";
import type { RepositoryGrant } from "@workspace/core/repositories";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { ServerOptions } from "../app/app";
import { apiCookieOptions } from "../http/cookies";
import { type Sessions, sessionSeconds } from "./sessions";
import type { SavedCredentials } from "./storage";

export function createSessionCookies(
  sessions: Sessions,
  options: ServerOptions,
) {
  const cookie = "session";
  const allowsProvider = (url: string) => options.byokUrls.includes(url);
  function currentSession(c: Context) {
    const key = getCookie(c, cookie);
    const session = sessions.get(key);
    // A deployment may have tightened its provider allowlist since sign-in.
    if (session?.byokUrl && !allowsProvider(session.byokUrl)) {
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
    setCookie(
      c,
      cookie,
      key,
      apiCookieOptions(c, options.origin, sessionSeconds),
    );
  }
  function removeSession(c: Context) {
    sessions.remove(getCookie(c, cookie));
    deleteCookie(c, cookie, { path: "/api" });
  }
  return { currentSession, replaceSession, removeSession, allowsProvider };
}

export type SessionCookies = ReturnType<typeof createSessionCookies>;
export type CurrentSession = SessionCookies["currentSession"];
