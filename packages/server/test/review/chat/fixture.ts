import type { AnalysisEngine } from "@workspace/core/contracts";
import { expect, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../../../web/src/api/http";
import { createApp } from "../../../src/app/app";
import { Sessions } from "../../../src/sessions/sessions";
import { github } from "../../fixtures/repository";

export function fixture(
  file: {
    filename: string;
    status: string;
    patch: string;
    previous_filename?: string;
  } = { filename: "label.ts", status: "modified", patch: "+label" },
) {
  const credentials = { mode: "github", token: "model-token" } as const;
  const grant = { url: github, auth: "token", token: "stored-grant" } as const;
  const sessions = new Sessions();
  onTestFinished(() => sessions.close());
  const report = {
    summary: "Updates a label.\n\nOnly the wording changes.",
    level: "ok" as const,
    scores: fixtureScores(0),
  };
  const answer = vi.fn<AnalysisEngine["answerReview"]>(
    async () => "Only its wording.",
  );
  const titleConversation = vi.fn<AnalysisEngine["titleConversation"]>(
    async () => "Label wording changes",
  );
  const summarisePull = vi.fn(async () => report);
  const pull = {
    number: 7,
    title: "Label",
    head: { sha: "a".repeat(40) },
    base: { sha: "b".repeat(40) },
  };
  const app = createApp(
    {
      answerReview: answer,
      titleConversation,
      testConnection: vi.fn(),
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(async () => ({ ...report, findings: [] })),
      summarisePull,
    },
    { byokUrls: [] },
    sessions,
  );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url, init) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        "Bearer stored-grant",
      );
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/pulls/7")) return Response.json(pull);
      if (path.endsWith("/files")) return Response.json([file]);
      return Response.json([]);
    });
  onTestFinished(() => provider.mockRestore());
  function browser(connected: boolean, workspaceCookie?: string) {
    const cookie = [
      `session=${sessions.create(credentials, undefined, connected ? [grant] : [])}`,
      workspaceCookie,
    ]
      .filter(Boolean)
      .join("; ");
    const client = new HttpApiClient(async (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Cookie", cookie);
      return app.request(String(path), { ...init, headers });
    });
    return { client, cookie };
  }
  return {
    app,
    answer,
    titleConversation,
    browser,
    provider,
    credentials,
    summarisePull,
    pull,
  };
}
