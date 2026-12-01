import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/app/app";
import { login } from "../fixtures/repository";

afterEach(() => vi.restoreAllMocks());

it("correlates terminal stream failures without logging requests, chunks or exceptions", async () => {
  const output: string[] = [];
  vi.spyOn(console, "info").mockImplementation((line) => output.push(line));
  vi.spyOn(console, "error").mockImplementation((line) => output.push(line));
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
  const records = output.map((line) => JSON.parse(line));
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
  expect(output.join(" ")).not.toMatch(/private-|device-test-token/);
  expect(output.join(" ")).not.toContain(cookie.split("=")[1]);
});

it("records a cancelled SSE job only once, without waiting for a successful response", async () => {
  const output: string[] = [];
  vi.spyOn(console, "info").mockImplementation((line) => output.push(line));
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
    output
      .map((line) => JSON.parse(line))
      .filter((r) => r.action === "testConnection")
      .map((r) => r.outcome),
  ).toEqual(["started", "cancelled"]);
});
