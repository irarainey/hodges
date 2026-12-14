import {
  RepositoryAccessError,
  RepositoryError,
  RepositoryRateLimitError,
  ReviewSupersededError,
} from "@workspace/core/repositories";
import { expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { serverActivity } from "../../src/observability/activity";
import { github } from "../fixtures/repository";
import { fixture } from "../review/chat/fixture";

it.each([false, true])(
  "reports a changed comparison without retrying as a busy host (stream=%s)",
  async (stream) => {
    const records = captureActivity(serverActivity);
    const { browser, summarisePull, pull } = fixture();
    const write = summarisePull.getMockImplementation();
    expect.assert(write);
    summarisePull.mockImplementation(async () => {
      pull.title = "private-updated-wording";
      return write();
    });
    const { client } = browser(true);
    await expect(
      client.summarisePull(
        github,
        7,
        new AbortController().signal,
        undefined,
        undefined,
        undefined,
        {},
        stream ? vi.fn() : undefined,
      ),
    ).rejects.toBeInstanceOf(ReviewSupersededError);
    expect(summarisePull).toHaveBeenCalledOnce();
    expect(records.at(-1)).toMatchObject({
      reason: "review-superseded",
      httpStatus: 409,
    });
    expect(JSON.stringify(records)).not.toContain("private-updated-wording");
  },
);

it.each([
  {
    status: 401,
    reason: "authentication",
    error: RepositoryAccessError,
    transport: 400,
  },
  {
    status: 403,
    reason: "authorization",
    error: RepositoryAccessError,
    transport: 400,
  },
  {
    status: 403,
    reason: "rate_limit",
    error: RepositoryRateLimitError,
    transport: 429,
  },
  {
    status: 503,
    reason: "repository-service",
    error: RepositoryError,
    transport: 502,
  },
])(
  "delivers $status ($reason) to the review UI over JSON and SSE with distinct upstream diagnostics",
  async ({ status, reason, error, transport }) => {
    const records = captureActivity(serverActivity);
    const { browser, provider } = fixture();
    const { client } = browser(true);
    provider.mockImplementation(
      async () =>
        new Response("private-upstream-body", {
          status,
          statusText: "private-status",
          headers: {
            "x-request-id": "private-request-id",
            ...(reason === "rate_limit" && { "retry-after": "120" }),
          },
        }),
    );
    for (const stream of [false, true]) {
      const read = client.summarisePull(
        github,
        7,
        new AbortController().signal,
        undefined,
        undefined,
        undefined,
        {},
        stream ? vi.fn() : undefined,
      );
      await expect(read).rejects.toBeInstanceOf(error);
      await expect(read).rejects.toThrow(`HTTP ${status}`);
      await expect(read).rejects.not.toThrow(/private-|stored-grant/);
      if (reason === "rate_limit")
        await expect(read).rejects.toMatchObject({
          providerStatus: 403,
          retryAfterMs: expect.any(Number),
        });
      else await expect(read).rejects.toMatchObject({ status });
      expect(records.at(-1)).toMatchObject({
        action: "summarisePull",
        reason,
        httpStatus: transport,
        context: { providerStatus: status },
      });
      expect(records).toContainEqual(
        expect.objectContaining({
          action: "reviewExecution",
          reason,
          context: expect.objectContaining({
            provider: "github",
            providerStatus: status,
          }),
        }),
      );
    }
    expect(JSON.stringify(records)).not.toMatch(
      /private-|stored-grant|acme|model-token/,
    );
  },
);
