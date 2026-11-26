import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "./app";

const origin = "https://hodges.test";
const github = "https://github.com/acme/reviews";
const azure = "https://dev.azure.com/acme/Project%20One/_git/Changes";
const app = () =>
  createApp({ testConnection: vi.fn() }, { origin, byokUrls: [] });
type App = ReturnType<typeof app>;
async function login(api: App) {
  const response = await api.request("/api/auth", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "github", token: "device-test-token" }),
  });
  const cookie = response.headers.get("Set-Cookie")?.split(";")[0];
  if (!cookie) throw new Error("Expected session cookie");
  return cookie;
}
function connect(api: App, cookie: string, input: unknown) {
  return api.request("/api/repositories", {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
function queue(api: App, cookie: string, url: string, page = 1) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, page: String(page) })}`,
    { headers: { Cookie: cookie } },
  );
}
afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  { status: 401, auth: "github", hint: "Sign in again" },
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
    const { error } = await response.json();
    expect(error).toContain(`HTTP ${status}`);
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
    const { error } = await denied.json();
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

it("verifies a GitHub connection with the session's token and returns only open PR summaries", async () => {
  const api = app(),
    cookie = await login(api);
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json(
      [
        {
          number: 4,
          title: "Change",
          user: { login: "reviewer" },
          head: { ref: "topic" },
          base: { ref: "main" },
          extra: "not public",
        },
      ],
      { headers: { Link: '<https://api.github.com/>; rel="next"' } },
    ),
  );
  const added = await connect(api, cookie, {
    url: `${github}.git`,
    auth: "github",
  });
  expect(await added.json()).toBe(github);
  const list = await queue(api, cookie, github, 2);
  expect(await list.json()).toEqual({
    items: [
      {
        number: 4,
        title: "Change",
        author: "reviewer",
        source: "topic",
        target: "main",
      },
    ],
    more: true,
  });
  const [url, init] = fetcher.mock.calls[1];
  expect(String(url)).toBe(
    "https://api.github.com/repos/acme/reviews/pulls?state=open&per_page=30&page=2",
  );
  expect(init).toMatchObject({
    method: "GET",
    redirect: "error",
    headers: { Authorization: "Bearer device-test-token" },
  });
  const other = await login(api);
  expect((await queue(api, other, github)).status).toBe(403);
  await api.request("/api/auth", {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
  expect((await queue(api, cookie, github)).status).toBe(401);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("keeps an Azure Code: Read token on the host and pages active PRs without following provider links", async () => {
  const api = app(),
    cookie = await login(api);
  const item = {
    pullRequestId: 7,
    title: "Change",
    createdBy: { displayName: "Reviewer" },
    sourceRefName: "refs/heads/topic",
    targetRefName: "refs/heads/main",
  };
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) =>
      new URL(String(address)).pathname.endsWith("/Changes")
        ? Response.json({ id: "00000000-0000-0000-0000-000000000001" })
        : Response.json({ value: Array(31).fill(item) }),
    );
  expect(
    await (
      await connect(api, cookie, {
        url: azure,
        auth: "token",
        token: "azure-test-token",
      })
    ).json(),
  ).toBe(azure);
  const response = await queue(api, cookie, azure, 2);
  const data = await response.json();
  expect(data.more).toBe(true);
  expect(data.items).toHaveLength(30);
  expect(data.items[0]).toEqual({
    number: 7,
    title: "Change",
    author: "Reviewer",
    source: "topic",
    target: "main",
  });
  expect(String(fetcher.mock.calls[0][0])).toBe(
    "https://dev.azure.com/acme/Project%20One/_apis/git/repositories/Changes?api-version=7.1",
  );
  const [url, init] = fetcher.mock.calls[3];
  const endpoint = new URL(String(url));
  expect(endpoint.origin + endpoint.pathname).toBe(
    "https://dev.azure.com/acme/Project%20One/_apis/git/repositories/00000000-0000-0000-0000-000000000001/pullrequests",
  );
  expect(Object.fromEntries(endpoint.searchParams)).toEqual({
    "api-version": "7.1",
    "searchCriteria.status": "active",
    $skip: "30",
    $top: "31",
  });
  expect(init).toMatchObject({
    method: "GET",
    redirect: "error",
    headers: { Authorization: `Basic ${btoa(":azure-test-token")}` },
  });
});

it("does not register denied access, forward tokens to arbitrary hosts, or use Copilot credentials for Azure", async () => {
  const api = app(),
    cookie = await login(api);
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("private failure", { status: 403 }));
  for (const url of [
    "https://github.com.example.test/acme/reviews",
    "https://user:pass@github.com/acme/reviews",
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
