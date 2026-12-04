import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { loggedWebClient, webActivity } from "../../src/api/activity";
import { HttpApiClient } from "../../src/api/http";
import { listenForInterfaceErrors } from "../../src/app/interface-errors";

afterEach(() => vi.restoreAllMocks());

it("reports uncaught client exceptions and rejected promises without their payloads", () => {
  const records = captureActivity(webActivity);
  const target = new EventTarget();
  listenForInterfaceErrors(target);
  target.dispatchEvent(
    Object.assign(new Event("error"), { error: new TypeError("private-file") }),
  );
  target.dispatchEvent(
    Object.assign(new Event("unhandledrejection"), {
      reason: new Error("private-answer", {
        cause: new Error("TLS at private-url"),
      }),
    }),
  );
  expect(records.filter((r) => r.outcome === "failed")).toMatchObject([
    { source: "web", action: "interfaceError", reason: "type-error" },
    { source: "web", action: "unhandledRejection", reason: "tls" },
  ]);
  expect(JSON.stringify(records)).not.toContain("private-");
});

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

it("logs starting a fresh conversation without its identifiers or transcript", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(
    new HttpApiClient(async () =>
      Response.json({
        thread: {
          id: "private-chat",
          reviewSummary: "private-review",
          turns: [],
        },
      }),
    ),
  );
  await api.reviewChat("https://github.com/private-org/private-repo", 94852, {
    action: "restart",
    id: "private-chat",
    expectedUpdatedAt: 123,
  });
  expect(records.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["restartConversation", "started"],
    ["restartConversation", "completed"],
  ]);
  expect(JSON.stringify(records)).not.toMatch(/private-|94852/);
});

it("distinguishes a host PR validation failure from the HTTP status used to deliver it", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(
    new HttpApiClient(async () =>
      Response.json(
        {
          error: "private-value",
          code: "HODGES-PR-INVALID-DETAILS",
        },
        { status: 400 },
      ),
    ),
  );
  await expect(
    api.getPullDetails("https://github.com/private-org/private-repo", 7),
  ).rejects.toThrow("unexpected pull request details");
  expect(records[0].pullKey).toMatch(/^[0-9a-f]{64}$/);
  expect(records[1]).toMatchObject({
    pullKey: records[0].pullKey,
    reason: "unexpected-pr-details",
    httpStatus: 400,
  });
  expect(JSON.stringify(records)).not.toContain("private-");
});
