import { ReviewFormatError } from "@workspace/core/pull-report";
import { expect, it, onTestFinished, vi } from "vitest";
import { createApp } from "../../src/app/app";
import { Sessions } from "../../src/sessions/sessions";
import { login } from "../fixtures/repository";
import {
  fileReport,
  repo,
  fixture as reviewFixture,
  signal,
} from "../fixtures/review-flow";

function fixture() {
  const out = vi.spyOn(console, "info").mockImplementation(() => {});
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  const sessions = new Sessions();
  onTestFinished(() => {
    sessions.close();
    vi.restoreAllMocks();
  });
  return { out, err, sessions };
}

it("reports review timing and work counts to the opted-in workspace without provider data", async () => {
  const { out } = fixture();
  let broken = true;
  const { client } = reviewFixture(2, 20, async (_, file) => {
    if (broken && file.path === "f1.ts")
      throw new ReviewFormatError("private-correction");
    return {
      ...fileReport,
      model: "gpt-4.1",
      findings: [
        {
          area: "correctness",
          kind: "incorrect",
          side: "after",
          startLine: 1,
          endLine: 1,
          comment: "private-finding",
        },
      ],
    };
  });
  await client.getPreferences();
  await client.updatePreferences({ changes: { diagnosticLogging: true } });
  const review = () =>
    client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      "private-model",
      undefined,
      { concurrency: 2 },
    );
  await review();
  const lines = out.mock.calls.flat().join("\n");
  expect(lines).toMatch(
    /review execution: completed[^\n]*totalMs=\d+[^\n]*firstFileMs=\d+/,
  );
  expect(lines).toMatch(/fileAssessments=2\b/);
  expect(lines).toContain("provider=github");
  expect(lines).toContain("account=copilot");
  expect(lines).toContain("selectedModels=custom-or-unlisted");
  expect(lines).toContain("usedModels=gpt-4.1");
  expect(lines).toContain("commitsListed=0");
  expect(lines).toContain("riskLevel=risky");
  expect(lines).toContain("riskAreas=correctness");
  expect(lines).toContain("risk_incorrect=1");
  expect(lines).toContain("file-review:review-format(1)");
  expect(lines).toContain("read review snapshot: completed");
  expect(lines).toMatch(/modelCount=1 concurrencyLimit=2\b/);
  expect(lines).toMatch(
    /filesListed=2 filesExcluded=0 filesReviewed=1 filesUnavailable=0 filesFailed=1\b/,
  );
  expect(lines).not.toContain(repo);
  broken = false;
  out.mockClear();
  await review();
  const retry = out.mock.calls.flat().join("\n");
  expect(retry).toMatch(/filesReviewed=2 filesUnavailable=0 filesFailed=0\b/);
  expect(retry).toContain("fileCacheHits=1");
  expect(retry).toContain("risk_incorrect=2");
  expect(lines + retry).not.toMatch(/private-|f[01]\.ts/);
});

it("stops logging an already-running stream when its workspace turns diagnostics off", async () => {
  const { out, err, sessions } = fixture();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  onTestFinished(release);
  const app = createApp(
    {
      testConnection: async (_, emit) => {
        emit("private-answer");
        await wait;
        throw new Error("private-exception");
      },
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull: vi.fn(),
    },
    { byokUrls: [] },
    sessions,
  );
  const workspace = (await app.request("/api/preferences")).headers
    .getSetCookie()[0]
    .split(";")[0];
  const headers = {
    Cookie: `${await login(app)}; ${workspace}`,
    "Content-Type": "application/json",
  };
  const enable = (enabled: boolean) =>
    app.request("/api/preferences", {
      headers,
      method: "PUT",
      body: JSON.stringify({ changes: { diagnosticLogging: enabled } }),
    });
  expect((await enable(true)).ok).toBe(true);
  const stream = await app.request("/api/connection", {
    headers,
    method: "POST",
  });
  expect(out.mock.calls.flat().join(" ")).toContain(
    "test model connection: started",
  );
  expect((await enable(false)).ok).toBe(true);
  out.mockClear();
  release();
  expect(await stream.text()).toContain("event: error");
  expect(err).not.toHaveBeenCalled();
  expect(out).not.toHaveBeenCalled();
});

it("streams only opted-in workspaces to the host console and rejects arbitrary renderer text", async () => {
  const { out, err, sessions } = fixture();
  const app = createApp(
    {
      testConnection: vi.fn(),
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull: vi.fn(),
    },
    { byokUrls: [] },
    sessions,
  );
  async function workspace() {
    const res = await app.request("/api/preferences");
    return res.headers.getSetCookie()[0].split(";")[0];
  }
  const opted = await workspace();
  const other = await workspace();
  const json = (cookie: string, method: string, value: unknown) => ({
    method,
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  const set = (enabled: boolean) =>
    app.request(
      "/api/preferences",
      json(opted, "PUT", { changes: { diagnosticLogging: enabled } }),
    );
  const event = {
    source: "web",
    action: "copyText",
    outcome: "failed",
    operation: 8,
    extra: "private-clipboard",
  };
  const send = (cookie: string, record: unknown) =>
    app.request("/api/diagnostics/renderer", json(cookie, "POST", [record]));
  expect((await send(opted, event)).status).toBe(403);
  expect(out).not.toHaveBeenCalled();
  expect(err).not.toHaveBeenCalled();
  expect((await set(true)).status).toBe(200);
  await app.request("/api/auth?token=private-token", {
    headers: { Cookie: opted },
  });
  expect(out.mock.calls.flat().join(" ")).toContain("status: completed");
  expect(out.mock.calls[0]?.[0]).toMatch(
    /^# Hodges \d+\.\d+\.\d+ \| server \| \S+ \S+ \|/,
  );
  expect((await send(opted, event)).status).toBe(204);
  expect(
    out.mock.calls.filter(([line]) => String(line).startsWith("# Hodges ")),
  ).toHaveLength(1);
  expect(
    (
      await send(opted, {
        ...event,
        context: { selectedModels: "private-name" },
      })
    ).status,
  ).toBe(400);
  expect(err.mock.calls.flat().join(" ")).toContain(
    "[web #8] copy text: failed",
  );
  expect(
    (await send(opted, { ...event, action: "private-injected\nline" })).status,
  ).toBe(400);
  expect(JSON.stringify([...out.mock.calls, ...err.mock.calls])).not.toContain(
    "private-",
  );
  out.mockClear();
  err.mockClear();
  await app.request("/api/auth", { headers: { Cookie: other } });
  expect((await send(other, event)).status).toBe(403);
  expect(out).not.toHaveBeenCalled();
  expect(err).not.toHaveBeenCalled();
  expect((await set(false)).status).toBe(200);
  out.mockClear();
  await app.request("/api/auth", { headers: { Cookie: opted } });
  expect((await send(opted, event)).status).toBe(403);
  expect(out).not.toHaveBeenCalled();
  expect(err).not.toHaveBeenCalled();
});
