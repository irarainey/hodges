import type { AnalysisEngine } from "@workspace/core/contracts";
import { vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../../web/src/api/http";
import { createApp } from "../../src/app/app";
import { Sessions } from "../../src/sessions/sessions";

export const repo = "https://github.com/example/fixture";

export const report = {
  level: "risky",
  scores: {
    ...fixtureScores(1),
    correctness: {
      score: 3,
      reason: "The new path can leave jobs unfinished after a restart.",
    },
  },
  summary:
    "Changes how jobs restart.\n\nInterrupted jobs can now be left unfinished.",
} as const;

export const fileReport = { ...report, findings: [] };

export const clearWording = {
  verdict: "Clear" as const,
  explanation: {
    reason:
      "The wording identifies the change to how interrupted jobs restart.",
  },
};

export const signal = () => new AbortController().signal;

export function fixture(
  count: number,
  chars: number,
  file: AnalysisEngine["summariseFile"] = async () => fileReport,
  beforeRead?: (
    url: URL,
    signal?: AbortSignal | null,
  ) => Promise<void> | Promise<Response | undefined>,
  checkDescription?: AnalysisEngine["checkDescription"],
) {
  const sessions = new Sessions();
  const cookie = sessions.create({ mode: "github", token: "fixture" });
  const session = sessions.get(cookie);
  if (!session) throw new Error("Expected fixture session");
  session.setGrant({ url: repo, auth: "github" });
  let version = 0;
  let fileCount = count;
  let changedFile = 0;
  let description: string | null = "";
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = new URL(String(address));
    reads.push(url.pathname);
    const response = await beforeRead?.(url, init?.signal);
    if (response) return response;
    if (url.pathname === "/user") return Response.json({ id: 21 });
    if (url.pathname.endsWith("/reviews")) return Response.json([]);
    if (url.pathname.endsWith("/pulls")) return Response.json([]);
    if (url.pathname.endsWith("/files")) {
      const offset = 100 * (Number(url.searchParams.get("page") ?? 1) - 1);
      return Response.json(
        Array.from({ length: Math.min(fileCount - offset, 100) }, (_, i) => ({
          filename: `f${i + offset}.ts`,
          status: i + offset >= count ? "added" : "modified",
          patch: `+${(version && i + offset === changedFile ? "b" : "a").repeat(chars - 1)}`,
        })),
        offset + 100 < fileCount
          ? {
              headers: {
                link: `<fixture>; rel="next", <https://example.invalid/?page=${Math.ceil(fileCount / 100)}>; rel="last"`,
              },
            }
          : undefined,
      );
    }
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    const sha = (version + 1).toString(16).padStart(40, "0");
    if (url.pathname.endsWith(`/git/commits/${sha}`))
      return Response.json({ sha });
    if (url.pathname.endsWith(`/commits/${sha}`))
      return Response.json({
        sha,
        commit: { message: "Change restart handling" },
        files: [{ filename: "head.ts", status: "added", patch: "+resume()" }],
      });
    if (url.pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Fixture",
        body: description,
        head: { sha },
        base: { sha: "f".repeat(40), ref: "main" },
      });
    throw Error("Unexpected fixture read");
  });
  const summarisePull = vi.fn<AnalysisEngine["summarisePull"]>(
    async () => report,
  );
  const summariseFile = vi.fn(file);
  const combineOverviewGroup = vi.fn<
    NonNullable<AnalysisEngine["combineOverviewGroup"]>
  >(async (_, inputs) => [{ path: inputs[0].path, summary: report.summary }]);
  const app = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull,
      combineOverviewGroup,
      checkDescription,
    },
    { byokUrls: [] },
    sessions,
  );
  let workspaceCookie = "";
  const client = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set(
      "Cookie",
      [`session=${cookie}`, workspaceCookie].filter(Boolean).join("; "),
    );
    const result = await app.request(String(path), { ...init, headers });
    if (path === "/api/preferences") {
      const workspace = result.headers
        .getSetCookie()
        .find(
          (value) =>
            value.startsWith("workspace=") && value.includes("Path=/api;"),
        );
      if (workspace) workspaceCookie = workspace.split(";")[0];
    }
    return result;
  });
  return {
    app,
    cookie: `session=${cookie}`,
    client,
    reviews: session.reviews,
    reads,
    describe: (body: string | null) => {
      description = body;
    },
    summarisePull,
    summariseFile,
    combineOverviewGroup,
    push: (index = 0, added = 0) => {
      changedFile = index;
      fileCount += added;
      version++;
    },
  };
}

export function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
