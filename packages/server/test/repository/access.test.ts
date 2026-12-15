import { afterEach, expect, it, vi } from "vitest";
import {
  app,
  azure,
  connect,
  github,
  login,
  queue,
} from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
});

function azureRead(pathname: string) {
  return Response.json(
    pathname.endsWith("/pullrequests")
      ? { value: [] }
      : { id: "00000000-0000-0000-0000-000000000001" },
  );
}

it("reports only repository addresses granted to the current sign-in, including after signing out and back in", async () => {
  const api = app();
  const first = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { hostname, pathname } = new URL(String(input));
    if (hostname === "api.github.com")
      return Response.json(pathname === "/user" ? { login: "reviewer" } : []);
    const auth = new Headers(init?.headers).get("Authorization");
    if (auth !== `Basic ${btoa(":private-fixture-pat")}`)
      return new Response(null, { status: 401 });
    return azureRead(pathname);
  });
  const status = async (Cookie: string) =>
    (await api.request("/api/auth", { headers: { Cookie } })).json();
  const githubGrant = { url: github, auth: "github" };
  const azureGrant = {
    url: azure,
    auth: "token",
    token: "private-fixture-pat",
  };
  for (const grant of [githubGrant, azureGrant])
    expect((await connect(api, first, grant)).ok).toBe(true);
  const before = await status(first);
  expect(before.connectedRepositories).toEqual([github, azure]);
  expect(before.tokenRepositories).toEqual([azure]);
  expect(JSON.stringify(before)).not.toMatch(
    /private-fixture-pat|device-test-token/,
  );
  await api.request("/api/auth", {
    method: "DELETE",
    headers: { Cookie: first },
  });
  const next = await login(api);
  expect(await status(first)).toEqual({ mode: "signed-out" });
  expect(await status(next)).not.toHaveProperty("connectedRepositories");
  expect((await connect(api, next, { ...azureGrant, token: "wrong" })).ok).toBe(
    false,
  );
  expect((await queue(api, next, azure)).status).toBe(403);
  for (const grant of [githubGrant, azureGrant]) {
    expect((await connect(api, next, grant)).ok).toBe(true);
    expect((await queue(api, next, grant.url)).ok).toBe(true);
  }
  expect((await status(next)).connectedRepositories).toEqual([github, azure]);
});

it("checks a saved token for just the new repository in the same session and organisation", async () => {
  const api = app();
  const cookie = await login(api);
  const otherSession = await login(api);
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      azureRead(new URL(String(input)).pathname),
    );
  const token = "private-azure-pat";
  const source = { url: azure, auth: "token", token };
  expect((await connect(api, cookie, source)).ok).toBe(true);
  provider.mockClear();
  const input = {
    url: "https://dev.azure.com/ACME/Other/_git/Project",
    auth: "token",
    tokenFrom: azure,
    expectedAccess: "disconnected",
  };
  for (const response of [
    await connect(api, otherSession, input),
    await connect(api, cookie, { ...input, url: github }),
    await connect(api, cookie, {
      ...input,
      url: input.url.replace("ACME", "other"),
    }),
    await connect(api, cookie, { ...input, expectedAccess: "token" }),
    await connect(api, cookie, { ...input, token: "unexpected" }),
  ])
    expect(response.ok).toBe(false);
  expect(provider).not.toHaveBeenCalled();

  provider.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await connect(api, cookie, input)).ok).toBe(false);
  expect((await queue(api, cookie, input.url)).status).toBe(403);
  const response = await connect(api, cookie, input);
  expect(await response.json()).toBe(input.url);
  for (const [endpoint, init] of provider.mock.calls) {
    expect(String(endpoint)).toContain("/ACME/Other/_apis/git/repositories/");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Basic ${btoa(`:${token}`)}`,
    );
  }
  provider.mockClear();
  expect((await connect(api, cookie, input)).ok).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  const status = await api.request("/api/auth", {
    headers: { Cookie: cookie },
  });
  expect(await status.json()).toMatchObject({
    tokenRepositories: [azure, input.url],
  });
});

it("does not save new access when the token source is removed during the provider check", async () => {
  const api = app();
  const cookie = await login(api);
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json([]));
  const source = { url: github, auth: "token", token: "private-source" };
  expect((await connect(api, cookie, source)).ok).toBe(true);
  provider.mockImplementationOnce(async () => {
    await api.request(
      `/api/repositories?${new URLSearchParams({ url: github })}`,
      {
        method: "DELETE",
        headers: { Cookie: cookie },
      },
    );
    return Response.json([]);
  });
  const url = "https://github.com/acme/new";
  const result = await connect(api, cookie, {
    url,
    auth: "token",
    tokenFrom: github,
    expectedAccess: "disconnected",
  });
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({
    error: expect.stringContaining("connection has changed"),
  });
  expect((await queue(api, cookie, url)).status).toBe(403);
});

it("rejects a stale batch choice without checking the token or replacing a working grant", async () => {
  const api = app();
  const cookie = await login(api);
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json([]));
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  provider.mockClear();
  const response = await connect(api, cookie, {
    url: github,
    auth: "token",
    token: "private-replacement",
    expectedAccess: "disconnected",
  });
  expect(response.ok).toBe(false);
  expect(await response.json()).toMatchObject({
    error: expect.stringContaining("access has changed"),
  });
  expect(provider).not.toHaveBeenCalled();
});

it("forgets only the selected grant in the current session, without contacting the provider", async () => {
  const api = app();
  const a = await login(api);
  const b = await login(api);
  const other = "https://github.com/acme/other";
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json([]));
  for (const [cookie, url] of [
    [a, github],
    [a, other],
    [b, github],
  ])
    expect((await connect(api, cookie, { url, auth: "github" })).ok).toBe(true);
  provider.mockClear();
  const remove = (cookie: string) =>
    api.request(`/api/repositories?${new URLSearchParams({ url: github })}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
  expect((await remove(a)).status).toBe(204);
  expect((await remove(a)).status).toBe(204);
  expect((await remove("")).status).toBe(204);
  expect((await queue(api, a, github)).status).toBe(403);
  expect(provider).not.toHaveBeenCalled();
  expect((await queue(api, a, other)).ok).toBe(true);
  expect((await queue(api, b, github)).ok).toBe(true);
});

it.each([
  { status: 401, auth: "github", hint: "Reconnect GitHub" },
  { status: 401, auth: "token", hint: "expired or revoked" },
  {
    status: 403,
    auth: "github",
    hint: "installed on the repository owner's account",
  },
  { status: 403, auth: "token", hint: "token's resource owner" },
  {
    status: 404,
    auth: "token",
    hint: "Check the repository URL",
  },
  {
    status: 403,
    headers: { "x-ratelimit-remaining": "0" },
    auth: "github",
    hint: "Wait before retrying",
  },
  { status: 429, auth: "token", hint: "Wait before retrying" },
] as const)(
  "explains GitHub HTTP $status for $auth access ($hint) without granting access",
  async ({ status, headers, auth, hint }) => {
    const api = app(),
      cookie = await login(api);
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("private upstream detail", { status, headers }),
      );
    const response = await connect(api, cookie, {
      url: github,
      auth,
      ...(auth === "token" && { token: "repo-test-token" }),
    });
    expect(response.ok).toBe(false);
    const { error, reconnect } = await response.json();
    expect(error).toContain(`HTTP ${status}`);
    expect(reconnect).toBe(hint === "Wait before retrying" ? undefined : true);
    expect(error).toContain(hint);
    expect(error).not.toMatch(/private upstream detail|repo-test-token/);
    expect((await queue(api, cookie, github)).status).toBe(403);
    expect(request).toHaveBeenCalledOnce();
  },
);

it.each([
  { issue: "installation", hint: "no installation of this app on acme" },
  { issue: "permission", hint: "has not granted pull request read access" },
  { issue: "selection", hint: "does not list acme/reviews" },
  { issue: "inconclusive", hint: "Could not verify the app installation" },
  { issue: "listed", hint: "request ID: ABCD:1234" },
])(
  "diagnoses a private repo 404 ($issue) and retries with the same GitHub sign-in",
  async ({ issue, hint }) => {
    const api = app();
    const cookie = await login(api);
    let canReadPulls = false;
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        expect(init).toMatchObject({
          method: "GET",
          redirect: "error",
          headers: { Authorization: "Bearer device-test-token" },
        });
        const endpoint = new URL(String(url));
        expect(endpoint.origin).toBe("https://api.github.com");
        const notFound = () =>
          new Response("private upstream detail", {
            status: 404,
            headers: { "x-github-request-id": "ABCD:1234" },
          });
        switch (endpoint.pathname) {
          case "/repos/acme/reviews/pulls":
            return canReadPulls ? Response.json([]) : notFound();
          case "/repos/acme/reviews":
            return issue === "listed"
              ? Response.json({ private: true })
              : notFound();
          case "/user":
            return Response.json({
              login: "example-user",
              email: "not-for-ui@example.test",
            });
          case "/user/installations":
            if (issue === "inconclusive")
              return new Response(null, { status: 403 });
            return Response.json(
              issue === "installation"
                ? { total_count: 0, installations: [] }
                : {
                    total_count: 1,
                    installations: [
                      {
                        id: 123,
                        account: { login: "Acme" },
                        permissions:
                          issue === "permission"
                            ? {}
                            : { pull_requests: "read" },
                      },
                    ],
                  },
            );
          case "/user/installations/123/repositories":
            return Response.json(
              issue === "listed"
                ? {
                    total_count: 1,
                    repositories: [
                      { full_name: "Acme/Reviews", private: true },
                    ],
                  }
                : {
                    total_count: 1,
                    repositories: [{ full_name: "Acme/not-for-ui" }],
                  },
            );
          default:
            throw new Error("Unexpected GitHub endpoint");
        }
      });
    const grant = { url: github, auth: "github" };
    const denied = await connect(api, cookie, grant);
    expect(denied.ok).toBe(false);
    const { error, reconnect } = await denied.json();
    expect(reconnect).toBe(
      ["installation", "permission", "selection"].includes(issue)
        ? true
        : undefined,
    );
    expect(error).toContain(
      "HTTP 404 for pull requests on acme/reviews. Signed in as @example-user.",
    );
    expect(error).toContain(hint);
    expect(error).not.toMatch(
      /device-test-token|private upstream detail|not-for-ui/,
    );
    expect((await queue(api, cookie, github)).status).toBe(403);

    canReadPulls = true;
    fetcher.mockClear();
    expect(await (await connect(api, cookie, grant)).json()).toBe(github);
    expect(await (await queue(api, cookie, github)).json()).toEqual({
      items: [],
      more: false,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

it("does not register denied access, forward tokens to arbitrary hosts, or use Copilot credentials for Azure", async () => {
  const api = app(),
    cookie = await login(api);
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("private failure", { status: 403 }));
  for (const url of [
    "https://github.com.example.test/acme/reviews",
    "https://user:pass@github.com/acme/reviews",
    "https://acme@github.com/acme/reviews",
    azure.replace("https://", "https://other@"),
    azure.replace("https://", "https://acme:password@"),
    `${github}?token=secret`,
  ]) {
    expect(
      (await connect(api, cookie, { url, auth: "token", token: "test" }))
        .status,
    ).toBe(400);
  }
  expect(
    (await connect(api, cookie, { url: azure, auth: "github" })).status,
  ).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
  const denied = await connect(api, cookie, {
    url: github,
    auth: "token",
    token: "separate-test-token",
  });
  expect(denied.status).toBe(400);
  expect(await denied.text()).not.toMatch(
    /private failure|separate-test-token/,
  );
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    Authorization: "Bearer separate-test-token",
  });
  expect((await queue(api, cookie, github)).status).toBe(403);
});
