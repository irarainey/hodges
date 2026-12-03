import { afterEach, expect, it, vi } from "vitest";
import { github, login, origin, queue } from "../fixtures/repository";
import { fixture, storageTestConfig } from "../fixtures/session-storage";

vi.setConfig(storageTestConfig);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("restores browser-scoped preferences across restart and sign-out without restoring repository authority", async () => {
  const f = fixture();
  const endpoint = "/api/preferences";
  const get = (Cookie = "") => f.api.request(endpoint, { headers: { Cookie } });
  const put = (Cookie: string, data: unknown, Origin = origin) =>
    f.api.request(endpoint, {
      method: "PUT",
      headers: { Cookie, Origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const first = await get();
  expect(await first.json()).toBeNull();
  const cookie = first.headers.get("set-cookie")?.split(";")[0] ?? "";
  const auth = await login(f.api);
  const signedIn = `${auth}; ${cookie}`;
  const previous = "https://github.com/acme/previous";
  await put(signedIn, {
    changes: { repository: { action: "add", url: previous } },
  });
  const changed = await put(signedIn, {
    changes: {
      repository: { action: "add", url: github },
      models: { github: "chosen" },
      autoSummarise: false,
      reviewLength: "long",
      concurrentReviews: 2,
    },
  });
  expect(changed.status).toBe(200);
  expect(f.sessions.get(auth.slice("session=".length))?.slots.capacity).toBe(2);
  const expected = await changed.json();
  expect(expected).toMatchObject({
    repositories: [github, previous],
    autoSummarise: false,
    models: { github: "chosen" },
  });
  const reconnected = await put(signedIn, {
    changes: { repository: { action: "add", url: previous } },
  });
  expect(await reconnected.json()).toEqual(expected);
  expect((await queue(f.api, signedIn, github)).status).toBe(403);
  expect(
    (await put(cookie, { changes: { apiKey: "unexpected" } })).status,
  ).toBe(400);
  expect(
    (
      await put(
        cookie,
        { changes: { autoSummarise: true } },
        "https://different.invalid",
      )
    ).status,
  ).toBe(403);
  await f.api.request("/api/auth", {
    method: "DELETE",
    headers: { Cookie: signedIn },
  });
  f.restart();
  expect(await (await get(cookie)).json()).toEqual(expected);
  expect(await (await get()).json()).toBeNull();
  expect(
    (await put("workspace=forged", { changes: { autoSummarise: true } }))
      .status,
  ).toBe(400);
  expect((await queue(f.api, cookie, github)).status).toBe(401);
  const lateImport = await put(cookie, {
    import: { ...expected, autoSummarise: true, repositories: [] },
  });
  expect(await lateImport.json()).toEqual(expected);
});
