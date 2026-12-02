import { afterEach, expect, it, vi } from "vitest";
import { GitHubConnection } from "../../src/auth/github-login";
import { repositoryReader } from "../../src/repository/reader";

afterEach(() => vi.restoreAllMocks());

it.each([
  {
    repo: "https://github.com/example/repo",
    allowed: "https://api.github.com/user",
    other: "https://dev.azure.com/",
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
