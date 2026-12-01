import type { Context } from "hono";

export function apiCookieOptions(
  c: Context,
  origin: string | undefined,
  maxAge: number,
) {
  return {
    httpOnly: true,
    sameSite: "Strict" as const,
    path: "/api",
    maxAge,
    secure: (origin ?? c.req.url).startsWith("https:"),
  };
}
