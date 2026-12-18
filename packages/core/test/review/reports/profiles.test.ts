import { expect, it } from "vitest";
import { reviewBudget } from "../../../src/contracts/api";
import { reviewPrompt } from "../../../src/prompts/builder";
import {
  parseFileReport,
  parsePullReport,
  ReviewFormatError,
} from "../../../src/review/reports/parse";
import {
  fileReviewProfile,
  scorecardAreas,
  scorecards,
} from "../../../src/review/reports/risk";
import { fixtureScores } from "../../fixtures/risk-scores";

it("routes source, guidance, ignore lists and machine-read settings to their own reviews", () => {
  for (const path of [
    "README",
    "Guides/SETUP.MD",
    "docs/guide.rst",
    "notes.txt",
    "logs\\build.LOG",
    ".env.build.log",
    "Dockerfile.md",
  ])
    expect(fileReviewProfile(path)).toBe("document");
  for (const path of [
    "README.ts",
    "CMakeLists.txt",
    "app.mdx",
    "model.py",
    "cli.js",
    "src/tool.config.test.ts",
    "worker.cpp",
    "include/api.h",
    "Card.vue",
    "App.tsx",
    "Makefile",
    "DockerfileParser.ts",
    "docs/Dockerfile.html",
    "styles/site.min.CSS",
    "styles/_theme.sass",
    "views/index.blade.php",
    "scripts/build.sh",
    "scripts/.env.setup.PS1",
    "tools/Dockerfile.bat",
    "src/Dockerfile.java",
    "build/Dockerfile.class",
    "src/Main.kt",
    "Models/Containerfile.CS",
    "Forms/Main.Designer.vb",
    "scripts/setup.vbs",
    "cmd/build/main.go",
    "src/lib.rs",
    "lib/tasks.rb",
    "Sources/App.swift",
    "migrations/001_create_tables.sql",
    "fixtures/Dockerfile.SQL",
    "scripts/prepare.cjs",
    "fixtures/Dockerfile.CJS",
    "scripts/.env.setup.cjs",
  ])
    expect(fileReviewProfile(path)).toBe("code");
  for (const path of [
    "package.json",
    "tsconfig.jsonc",
    "deploy.YML",
    "config.yaml",
    "service.ini",
    "Cargo.toml",
    "pyproject.toml",
    "tooling/options.TOML",
    "tooling/eslint.config.js",
    "apps\\web\\vite.CONFIG.TS",
    "tools/.gitignore",
    ".dockerignore",
    "Dockerfile.dev.dockerignore",
    "build.Dockerfile.dockerignore",
    ".npmignore",
    ".npmrc",
    "backend/.python-version",
    "uv.lock",
    "bun.lock",
    "requirements-dev.txt",
    "Requirements\\prod.TXT",
    ".env.example",
    "VERSION",
    "release/revision",
    "settings/app.LOCAL",
    "samples/worker.ts.example",
    "tools/custom.unknown",
    ".editorconfig",
    "Cargo.lock",
    "Dockerfile",
    "deploy\\DOCKERFILE.prod",
    "deploy/Dockerfile.js",
    "build/worker.Dockerfile",
    "Containerfile",
    "compose.yaml",
    "deploy/docker-compose.override.yml",
  ])
    expect(fileReviewProfile(path)).toBe("configuration");
});

it("scores prose by consequences for a reader without accepting a code scorecard in its place", () => {
  const budget = reviewBudget("file");
  const { instruction } = reviewPrompt("file", budget, "document");
  expect(instruction).toContain("Safety of guidance");
  expect(instruction).not.toContain('"accuracy"');
  expect(instruction).not.toContain('"performance"');
  const scores = Object.fromEntries(
    Object.keys(scorecards.document).map((key) => [
      key,
      {
        score: null,
        reason: "The changed line doesn't show the rest of the procedure.",
      },
    ]),
  );
  const json = JSON.stringify({
    summary:
      "The guide skips the backup.\n\nReaders no longer see that step before upgrading.",
    findings: [
      {
        area: "safety",
        kind: "loss",
        line: "-1",
        removal: "Without a backup, readers cannot restore a failed upgrade.",
      },
    ],
    scores: { ...scores, safety: 3 },
  });
  const patch = "@@ -1 +0,0 @@\n-Back up the data first.";
  const result = parseFileReport(json, budget, patch, "document");
  expect(result.level).toBe("risky");
  expect(scorecardAreas(result.scores).map((area) => area.label)).toEqual(
    Object.values(scorecards.document).map(({ label }) => label),
  );
  expect(() => parseFileReport(json, budget, patch, "code")).toThrow(
    ReviewFormatError,
  );
  for (const wrongScores of [fixtureScores(0), { ...scores, accuracy: 0 }])
    expect(() =>
      parseFileReport(
        JSON.stringify({
          summary: "Edit.\n\nOnly the guide changes.",
          findings: [],
          scores: wrongScores,
        }),
        budget,
        patch,
        "document",
      ),
    ).toThrow(ReviewFormatError);
});

it.each(["clarity", "completeness"])(
  "requires reassessment rather than publishing a serious document %s score",
  (area) => {
    const summary =
      "Renames an option in the guide.\n\nThe example still uses its old name.";
    const reason = "Readers must look up which option to use.";
    const scores = { safety: 0, clarity: 0, completeness: 0 };
    const file = (score: number) =>
      parseFileReport(
        JSON.stringify({
          summary,
          scores: {
            ...scores,
            [area]: score >= 3 ? score : { score, reason },
          },
          findings:
            score >= 3
              ? [{ area, line: "+1", comment: reason, kind: "guidance" }]
              : [],
        }),
        reviewBudget("file"),
        "@@ -1 +1 @@\n-Use A.\n+Use B.",
        "document",
      );
    const aggregate = (score: number) =>
      parsePullReport(
        JSON.stringify({
          changeCount: 1,
          summary,
          scores: Object.fromEntries(
            Object.keys(scores).map((key) => [
              key,
              { score: key === area ? score : 0, reason },
            ]),
          ),
        }),
        reviewBudget("whole PR"),
        "document",
      );
    for (const read of [file, aggregate]) {
      for (const serious of [3, 4])
        expect(() => read(serious)).toThrow(
          expect.objectContaining({
            kind: "score-document-limit",
            scoreArea: area,
            correction: expect.stringContaining("at most 2"),
          }),
        );
      expect(read(2).scores).toMatchObject({ [area]: { score: 2 } });
    }
  },
);

it("reviews configuration against its consumer and anchors serious findings to settings", () => {
  const budget = reviewBudget("file");
  const profile = fileReviewProfile("service.yaml");
  const { instruction } = reviewPrompt("file", budget, profile);
  expect(instruction).toContain("effective settings");
  expect(instruction).not.toContain('"correctness"');
  const patch = "@@ -1 +1 @@\n-auth: required\n+auth: disabled";
  const report = {
    summary:
      "The service no longer requires sign-in.\n\nThe authentication setting changes from required to disabled.",
    scores: { validity: 0, exposure: 4, compatibility: 0, operations: 0 },
    findings: [
      {
        area: "exposure",
        kind: "access",
        line: "+1",
        comment: "Unauthenticated callers can now read the private feed.",
      },
    ],
  };
  const read = (data: unknown) =>
    parseFileReport(JSON.stringify(data), budget, patch, profile);
  expect(() =>
    read({
      ...report,
      findings: [{ ...report.findings[0], comment: "Run: echo example" }],
    }),
  ).toThrow(ReviewFormatError);
  expect(read(report)).toMatchObject({
    level: "dangerous",
    findings: [{ area: "exposure", startLine: 1 }],
  });
  expect(
    Object.keys(read({ ...report, scores: 0, findings: [] }).scores),
  ).toEqual(Object.keys(scorecards.configuration));
  expect(() =>
    read({ ...report, scores: fixtureScores(0), findings: [] }),
  ).toThrow(ReviewFormatError);
  expect(() =>
    read({
      ...report,
      findings: [{ ...report.findings[0], area: "security" }],
    }),
  ).toThrow(ReviewFormatError);
});
