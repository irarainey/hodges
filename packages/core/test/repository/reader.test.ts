import { afterEach, expect, it, vi } from "vitest";
import { GitHubConnection } from "../../src/auth/github-login";
import { parseRepository, validateGrant } from "../../src/repository/address";
import { RepositoryAccessError } from "../../src/repository/errors";
import { RepositoryRateLimitError } from "../../src/repository/rate-limit";
import { repositoryReader } from "../../src/repository/reader";

afterEach(() => vi.restoreAllMocks());

it.each([
  [
    "https://gitlab.com/private-owner/private-project",
    401,
    "GitLab",
    /expired or revoked/,
  ],
  [
    "https://gitlab.com/private-owner/private-project",
    403,
    "GitLab",
    /Reporter.*read_api/,
  ],
  [
    "https://dev.azure.com/private-owner/private-project/_git/private-repo",
    401,
    "Azure DevOps",
    /expired or revoked/,
  ],
  [
    "https://dev.azure.com/private-owner/private-project/_git/private-repo",
    403,
    "Azure DevOps",
    /Code: Read.*Read permission/,
  ],
  [
    "https://github.com/private-owner/private-project",
    500,
    "GitHub",
    /Retry later.*service status/,
  ],
  [
    "https://gitlab.com/private-owner/private-project",
    502,
    "GitLab",
    /Retry later.*service status/,
  ],
  [
    "https://dev.azure.com/private-owner/private-project/_git/private-repo",
    503,
    "Azure DevOps",
    /Retry later.*service status/,
  ],
] as const)(
  "explains HTTP %s / %i without reading the provider body",
  async (url, status, name, remedy) => {
    const response = new Response("private-body", {
      status,
      statusText: "private-status",
      headers: { "x-request-id": "private-request-id" },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    const reader = repositoryReader(
      { url, auth: "token", token: "private-token" },
      { mode: "github", token: "unused" },
    );
    const read = reader.get(new URL(parseRepository(url).endpoint));
    await expect(read).rejects.toMatchObject({
      status,
      message: expect.stringContaining(name),
    });
    await expect(read).rejects.toThrow(remedy);
    await expect(read).rejects.toThrow(`HTTP ${status}`);
    await expect(read).rejects.not.toThrow(/private-/);
    if (status < 500)
      await expect(read).rejects.toBeInstanceOf(RepositoryAccessError);
    else await expect(read).rejects.not.toBeInstanceOf(RepositoryAccessError);
    expect(response.bodyUsed).toBe(false);
  },
);

it("keeps a GitHub 403 throttle distinct from denied access without trusting arbitrary retry text", async () => {
  vi.useFakeTimers();
  try {
    const url = "https://github.com/private-owner/private-project";
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("private-body", {
        status: 403,
        headers: {
          "retry-after": "private-header",
          "x-ratelimit-remaining": "0",
        },
      }),
    );
    const reader = repositoryReader(
      { url, auth: "token", token: "private-token" },
      { mode: "github", token: "unused" },
    );
    const endpoint = new URL(parseRepository(url).endpoint);
    for (let i = 0; i < 2; i++) {
      const read = reader.get(endpoint);
      await expect(read).rejects.toBeInstanceOf(RepositoryRateLimitError);
      await expect(read).rejects.toMatchObject({
        status: 429,
        providerStatus: 403,
        retryAfterMs: 60_000,
      });
      await expect(read).rejects.not.toThrow(/private-/);
    }
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  {
    repo: "https://github.com/example/repo",
    allowed: "https://api.github.com/user",
    other: "https://dev.azure.com/",
  },
  {
    repo: "https://gitlab.com/example/team/repo",
    allowed: "https://gitlab.com/api/v4/user",
    other: "https://api.github.com/",
  },
  {
    repo: "https://dev.azure.com/example/project/_git/repo",
    allowed: "https://dev.azure.com/example/_apis/connectionData",
    other: "https://api.github.com/",
  },
])(
  "restricts $repo reads to its own HTTPS API origin",
  async ({ repo, allowed, other }) => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}));
    const reader = repositoryReader(
      { url: repo, auth: "token", token: "fixture" },
      { mode: "github", token: "fixture" },
    );
    const { host } = new URL(allowed);
    for (const address of [
      other,
      "https://elsewhere.invalid/",
      `http://${host}/`,
      `https://${host}:8443/`,
      `https://user@${host}/`,
    ])
      await expect(reader.request(new URL(address))).rejects.toThrow(
        "Invalid repository API destination.",
      );
    expect(fetcher).not.toHaveBeenCalled();
    await reader.get(new URL(allowed));
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0][0])).toBe(allowed);
    expect(fetcher.mock.calls[0][1]?.redirect).toBe("error");
  },
);

it("keeps a GitLab project token on the configured project API, including subgroup projects", async () => {
  const project = "https://gitlab.com/example/team/repo";
  const endpoint = "https://gitlab.com/api/v4/projects/example%2Fteam%2Frepo";
  expect(parseRepository(`${project}.git`)).toEqual({
    provider: "gitlab",
    label: "example/team/repo",
    url: project,
    endpoint,
  });
  for (const address of [
    project.replace("https:", "http:"),
    project.replace("gitlab.com", "user:secret@gitlab.com"),
    project.replace("gitlab.com", "gitlab.com.example.test"),
    `${project}?token=private`,
    `${project}#main`,
    `${project}/-/settings`,
  ])
    expect(() => parseRepository(address)).toThrow();
  expect(() => validateGrant({ url: project, auth: "github" })).toThrow();
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json([]));
  const reader = repositoryReader(
    { url: project, auth: "token", token: "project-fixture" },
    { mode: "github", token: "model-fixture" },
  );
  for (const path of [
    "/users/sign_in",
    "/api/v4/projects/other%2Fproject/merge_requests",
  ])
    await expect(reader.get(new URL(path, project))).rejects.toThrow(
      "Invalid repository API destination.",
    );
  expect(fetcher).not.toHaveBeenCalled();
  await reader.get(await reader.pullsUrl());
  const [url, init] = fetcher.mock.calls[0];
  expect(String(url)).toBe(`${endpoint}/merge_requests`);
  expect(init?.method).toBe("GET");
  expect(init?.redirect).toBe("error");
  expect(new Headers(init?.headers).get("PRIVATE-TOKEN")).toBe(
    "project-fixture",
  );
  expect(new Headers(init?.headers).has("Authorization")).toBe(false);
});

it("validates before token renewal and sends only to the destination it checked", async () => {
  const connection = new GitHubConnection({ mode: "github", token: "fixture" });
  const renewal = vi.spyOn(connection, "currentToken");
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({}));
  const reader = repositoryReader(
    { url: "https://github.com/example/repo", auth: "github" },
    connection,
  );
  await expect(
    reader.get(new URL("https://elsewhere.invalid/")),
  ).rejects.toThrow("Invalid repository API destination.");
  expect(renewal).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();

  const endpoint = new URL("https://api.github.com/user");
  const reading = reader.get(endpoint);
  endpoint.hostname = "elsewhere.invalid";
  await reading;
  expect(String(fetcher.mock.calls[0][0])).toBe("https://api.github.com/user");
});
