import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { createApp } from "../../src/app/app";
import { serverActivity } from "../../src/observability/activity";
import { app, azure, connect, details, login } from "../fixtures/repository";

afterEach(() => vi.restoreAllMocks());

it("keeps the validation field on a handled HTTP error and the cause category on an unhandled one", async () => {
  const records = captureActivity(serverActivity);
  const api = app();
  api.get("/api/private-fixture", () => {
    const cause = Object.assign(new Error("private-path"), {
      code: "ECONNRESET",
    });
    throw Object.assign(new RangeError("private-message", { cause }), {
      name: "private-name",
      code: "private-code",
    });
  });
  const cookie = await login(api);
  const id = "00000000-0000-0000-0000-000000000007";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/pullrequests"))
      return Response.json({ value: [] });
    if (url.pathname.endsWith("/7"))
      return Response.json({
        repository: { id },
        pullRequestId: "private-invalid",
      });
    return Response.json({ id });
  });
  expect(
    (
      await connect(api, cookie, {
        url: azure,
        auth: "token",
        token: "private-pat",
      })
    ).ok,
  ).toBe(true);
  const response = await details(api, cookie, azure);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    code: "HODGES-PR-INVALID-DETAILS",
  });
  expect(records).toContainEqual(
    expect.objectContaining({
      action: "getPullDetails",
      outcome: "failed",
      httpStatus: 400,
      reason: "unexpected-pr-details",
      context: expect.objectContaining({
        provider: "azure-devops",
        account: "copilot",
        field: "pull.number",
      }),
    }),
  );
  expect((await api.request("/api/private-fixture")).status).toBe(500);
  expect(records).toContainEqual(
    expect.objectContaining({
      outcome: "failed",
      httpStatus: 500,
      reason: "range-error",
      context: expect.objectContaining({
        exception: "RangeError",
        causeCode: "ECONNRESET",
      }),
    }),
  );
  expect(JSON.stringify(records)).not.toContain("private-");
  expect(JSON.stringify(records)).not.toContain(id);
});

it("correlates terminal stream failures without logging requests, chunks or exceptions", async () => {
  const records = captureActivity(serverActivity);
  const api = createApp(
    {
      testConnection: async (_, emit) => {
        emit("private-provider-answer");
        throw new Error("TLS failure at private-endpoint?key=private-api-key");
      },
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull: vi.fn(),
    },
    { byokUrls: [] },
  );
  const cookie = await login(api);
  const response = await api.request(
    "/api/connection?prompt=private-question",
    {
      method: "POST",
      headers: { Cookie: cookie, Authorization: "Bearer private-token" },
    },
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("event: error");
  await api.request("/api/private-project/private-file");
  await api.request("/api/repositories/summary?commit=private-sha", {
    method: "POST",
  });
  const stream = records.filter((r) => r.action === "testConnection");
  expect(stream).toMatchObject([
    { source: "server", outcome: "started" },
    {
      source: "server",
      operation: stream[0].operation,
      outcome: "failed",
      reason: "tls",
    },
  ]);
  expect(records).toContainEqual(
    expect.objectContaining({ action: "unknownRequest", httpStatus: 404 }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      action: "reviewCommit",
      outcome: "denied",
      httpStatus: 401,
    }),
  );
  expect(JSON.stringify(records)).not.toMatch(/private-|device-test-token/);
  expect(JSON.stringify(records)).not.toContain(cookie.split("=")[1]);
});

it("records a cancelled SSE job only once, without waiting for a successful response", async () => {
  const records = captureActivity(serverActivity);
  const api = createApp(
    {
      testConnection: async (_, emit, signal) => {
        emit("private-test-output");
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      },
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull: vi.fn(),
    },
    { byokUrls: [] },
  );
  const response = await api.request("/api/connection", {
    method: "POST",
    headers: { Cookie: await login(api) },
  });
  expect.assert(response.body);
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  expect(
    records.filter((r) => r.action === "testConnection").map((r) => r.outcome),
  ).toEqual(["started", "cancelled"]);
});
