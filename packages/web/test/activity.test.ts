import { afterEach, expect, it, vi } from "vitest";
import { loggedWebClient } from "../src/api/activity";
import { HttpApiClient } from "../src/api/http";

afterEach(() => vi.restoreAllMocks());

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
