import type { AnalysisEngine } from "@workspace/core/contracts";
import { vi } from "vitest";
import { createApp } from "../../src/app/app";

export const engine: Pick<
  AnalysisEngine,
  "testConnection" | "summarisePull" | "summariseFile" | "listReviewModels"
> = {
  listReviewModels: vi.fn(),
  summariseFile: vi.fn(),
  summarisePull: vi.fn(),
  async testConnection(_, emit) {
    emit("first\nsecond");
    emit("!");
  },
};

export const app = () => createApp(engine, { byokUrls: [] });

export const login = {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ mode: "github", token: "fake-test-secret" }),
};
