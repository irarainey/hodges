import { vi } from "vitest";
import { createApp } from "../../src/app/app";

export const origin = "https://hodges.test";
export const github = "https://github.com/acme/reviews";
export const azure = "https://dev.azure.com/acme/Project%20One/_git/Changes";
export const app = () =>
  createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile: vi.fn(),
    },
    { origin, byokUrls: [] },
  );
type App = ReturnType<typeof app>;
export async function login(api: App) {
  const response = await api.request("/api/auth", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "github", token: "device-test-token" }),
  });
  const cookie = response.headers.get("Set-Cookie")?.split(";")[0];
  if (!cookie) throw new Error("Expected session cookie");
  return cookie;
}
export function connect(api: App, cookie: string, input: unknown) {
  return api.request("/api/repositories", {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
export function queue(
  api: App,
  cookie: string,
  url: string,
  page = 1,
  model?: string,
  length?: string,
) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, page: String(page), ...(model && { model }), ...(length && { length }) })}`,
    { headers: { Cookie: cookie } },
  );
}
export function details(
  api: App,
  cookie: string,
  url: string,
  number = 7,
  model?: string,
  length?: string,
) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, pull: String(number), ...(model && { model }), ...(length && { length }) })}`,
    { headers: { Cookie: cookie } },
  );
}
export function fileRequest(
  api: App,
  cookie: string,
  url: string,
  file: string,
  fingerprint?: string,
  model?: string,
  length?: string,
) {
  const summary = fingerprint !== undefined;
  return api.request(
    `/api/repositories${summary ? "/summary" : ""}?${new URLSearchParams({
      url,
      file,
      pull: "7",
      ...(summary && { fingerprint }),
      ...(model && { model }),
      ...(length && { length }),
    })}`,
    { method: summary ? "POST" : "GET", headers: { Cookie: cookie } },
  );
}
