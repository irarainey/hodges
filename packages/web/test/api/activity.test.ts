import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { loggedWebClient, webActivity } from "../../src/api/activity";
import { HttpApiClient } from "../../src/api/http";

afterEach(() => vi.restoreAllMocks());

it("logs the repository list read used by polling without identifying the repo or its PRs", async () => {
  const entries = captureActivity(webActivity);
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
  expect(entries.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["listPullRequests", "started"],
    ["listPullRequests", "completed"],
  ]);
  expect(JSON.stringify(entries)).not.toMatch(/private-|870449/);
});

it("logs a failed web operation without its arguments, response body or exception message", async () => {
  const records = captureActivity(webActivity);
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
  expect(records[0]).toMatchObject({
    source: "web",
    action: "reviewChat",
    outcome: "started",
  });
  expect(records[1]).toMatchObject({
    source: "web",
    action: "reviewChat",
    outcome: "failed",
    httpStatus: 502,
  });
  expect(JSON.stringify(records)).not.toContain("private-");
});
