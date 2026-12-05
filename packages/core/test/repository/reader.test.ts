import { afterEach, expect, it, vi } from "vitest";
import { GitHubConnection } from "../../src/auth/github-login";
import { parseRepository, validateGrant } from "../../src/repository/address";
import { repositoryReader } from "../../src/repository/reader";

afterEach(() => vi.restoreAllMocks());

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
