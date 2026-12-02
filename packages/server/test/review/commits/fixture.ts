import type { AnalysisEngine } from "@workspace/core/contracts";
import { vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../../../web/src/api/http";
import { createApp } from "../../../src/app/app";
import { Sessions } from "../../../src/sessions/sessions";
import { origin } from "../../fixtures/repository";

export const sha = "a".repeat(40);

export const parent = "b".repeat(40);

export const signal = () => new AbortController().signal;

export function fixture(url: string) {
  const sessions = new Sessions();
  const cookie = sessions.create({ mode: "github", token: "fixture-token" });
  sessions.get(cookie)?.setGrant({ url, auth: "token", token: "fixture-read" });
  const fields = {
    summary: "Changed a label.\n\nOnly the wording changes.",
    scores: fixtureScores(0),
    level: "ok" as const,
  };
  const summariseFile = vi.fn<AnalysisEngine["summariseFile"]>(async () => ({
    ...fields,
    findings: [],
  }));
  const summarisePull = vi.fn<AnalysisEngine["summarisePull"]>(
    async (_, evidence) => ({
      ...fields,
      summary: `${evidence.scope}\n\nOnly the wording changes.`,
    }),
  );
  const app = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull,
    },
    { origin, byokUrls: [] },
    sessions,
  );
  const client = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", `session=${cookie}`);
    return app.request(String(path), { ...init, headers });
  });
  return { client, summariseFile, summarisePull };
}
