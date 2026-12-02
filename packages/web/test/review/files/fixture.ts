import type { ApiClient, FileReport } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";

export const report: FileReport = {
  level: "low",
  scores: fixtureScores(1),
  findings: [],
  summary: "Updated text.",
};

export function api() {
  return {
    getFileChange: vi.fn<ApiClient["getFileChange"]>(
      async (_, __, path): Promise<FileChange> => {
        const file = { path, status: "modified" };
        if (path === "broken") throw new Error("Access denied");
        return path === "binary"
          ? { ...file, kind: "unavailable", reason: "Binary" }
          : {
              ...file,
              kind: "patch",
              partial: false,
              patch: "sample",
              fingerprint: path,
            };
      },
    ),
    summarisePull: vi.fn<ApiClient["summarisePull"]>(async () => report),
  };
}
