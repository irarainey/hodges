import { afterEach, expect, it, vi } from "vitest";
import { loggedWebClient } from "../../src/api/activity";
import { HttpApiClient } from "../../src/api/http";

afterEach(() => vi.restoreAllMocks());

it("logs the repository list read used by polling without identifying the repo or its PRs", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const api = new HttpApiClient();
  vi.spyOn(api, "listPullRequests").mockResolvedValue({
    items: [
      {
        number: 870449,
        title: "private-title",
        author: "private-author",
        source: "private-branch",
        target: "main",
      },
    ],
    more: false,
  });
  await loggedWebClient(api).listPullRequests(
    "https://github.com/private-org/private-repo",
    1,
  );
  const entries = info.mock.calls.map(([line]) => JSON.parse(line));
  expect(entries.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["listPullRequests", "started"],
    ["listPullRequests", "completed"],
  ]);
  expect(JSON.stringify(entries)).not.toMatch(/private-|870449/);
});

it("logs a failed web operation without its arguments, response body or exception message", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const api = loggedWebClient(
    new HttpApiClient(async () =>
      Response.json({ error: "private-provider-message" }, { status: 502 }),
    ),
  );
  await expect(
    api.reviewChat("private-repository", 123, {
      action: "ask",
      question: "private-question",
      id: "private-chat",
      expectedTurns: 0,
    }),
  ).rejects.toThrow("private-provider-message");
  expect(JSON.parse(info.mock.calls[0][0])).toMatchObject({
    source: "web",
    action: "reviewChat",
    outcome: "started",
  });
  expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
    source: "web",
    action: "reviewChat",
    outcome: "failed",
    httpStatus: 502,
  });
  expect(JSON.stringify([info.mock.calls, error.mock.calls])).not.toContain(
    "private-",
  );
});
