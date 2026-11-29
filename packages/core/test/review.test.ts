import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { reviewBudget } from "../src/contracts";
import { CopilotService } from "../src/copilot";
import { chatPrompt, reviewPrompt } from "../src/prompts";
import {
  parseFileReport,
  parsePullReport,
  ReviewFormatError,
  reviewMetadata,
} from "../src/pull-report";
import type {
  CommentTarget,
  HumanConfirmedComment,
  RiskAssessment,
} from "../src/pull-requests";
import { ReviewSession } from "../src/review-session";
import {
  fileReviewProfile,
  highestReviewLevel,
  overallRisk,
  queueRiskQualifier,
  scorecardAreas,
  scorecards,
} from "../src/risk";
import { fixtureScores } from "./risk-fixture";

const target: CommentTarget = {
  pullRequestUrl: "https://example.test/project/pull/12",
  commit: "revision",
  path: "store.ts",
  side: "right",
  line: 14,
};
const assessment: RiskAssessment = {
  level: "risky",
  confidence: 0.8,
  reasons: [
    "Concurrent updates can overwrite this value.",
    "Retries are unbounded.",
  ],
};

// Stand in for a Send captured from the editor, not an application token factory.
function sent(body: string, location = target) {
  return {
    action: "send-reviewed-edit",
    sendId: crypto.randomUUID(),
    target: location,
    body,
  } as HumanConfirmedComment;
}

function setup() {
  const reader = {
    getPullRequest: vi.fn(async () => ({
      id: "12",
      title: "Update",
      files: [],
    })),
  };
  const writer = {
    postReviewComment: vi.fn(async (_comment: HumanConfirmedComment) => {}),
  };
  const authorization = {
    requestRead: vi.fn(async () => reader),
    requestComment: vi.fn(async (_comment: HumanConfirmedComment) => writer),
  };
  return { authorization, writer };
}

describe("drafting and review authority", () => {
  it("uses the same pair-programmer guidance for file, commit and PR reviews and follow-up chat", () => {
    const guidance = readFileSync(
      new URL("../src/prompts/pair-programmer.md", import.meta.url),
      "utf8",
    )
      .replaceAll("\r\n", "\n")
      .trim();
    for (const scope of ["file", "commit", "whole PR"] as const) {
      expect(
        reviewPrompt(scope, reviewBudget(scope, "medium")).instruction,
      ).toContain(guidance);
    }
    expect(chatPrompt.instruction).toContain(guidance);
  });

  it("shows the highest completed rating without treating missing or unrated reviews as OK", () => {
    expect(highestReviewLevel([undefined])).toBeUndefined();
    expect(highestReviewLevel(["unrated", undefined])).toBe("unrated");
    expect(highestReviewLevel(["unrated", "ok"])).toBe("ok");
    expect(highestReviewLevel(["medium", "risky", "low", undefined])).toBe(
      "risky",
    );
  });

  it("bounds evidence, discloses omissions and never defaults an invalid response to low risk", () => {
    const evidence = reviewMetadata({
      title: "Change",
      description: "x".repeat(10_000),
      commits: { items: [], truncated: false },
      files: {
        items: Array.from({ length: 61 }, (_, i) => ({
          path: `file-${i}`,
          status: "added",
        })),
        truncated: false,
      },
    });
    expect(evidence.partial).toBe(true);
    expect(evidence.description.length).toBeLessThan(3500);
    for (const value of [
      { level: "low", summary: "Change", rationale: " " },
      { level: "approved", summary: "Looks good", rationale: "Routine" },
    ]) {
      expect(() =>
        parsePullReport(JSON.stringify(value), reviewBudget("whole PR")),
      ).toThrow();
    }
    const report = {
      scores: fixtureScores(null),
      summary:
        "The diff updates deployment settings.\n\nIt doesn't show which service reads those settings.",
    };
    expect(
      parsePullReport(
        JSON.stringify(report),
        reviewBudget("whole PR", "short"),
      ),
    ).toEqual({ ...report, level: "unrated" });
  });

  it.each([
    [0, "ok"],
    [1, "low"],
    [2, "medium"],
    [3, "risky"],
    [4, "dangerous"],
  ] as const)(
    "uses the same severity for score %i in every area",
    (score, level) => {
      const paragraph = "Evidence for the change.";
      for (const area of Object.keys(scorecards.code)) {
        const scores = {
          ...fixtureScores(null),
          [area]: { score, reason: "Evidence for this finding." },
        };
        const report = { summary: `${paragraph}\n\n${paragraph}`, scores };
        expect(
          parsePullReport(
            JSON.stringify(report),
            reviewBudget("whole PR", "short"),
          ),
        ).toEqual({ ...report, level });
      }
    },
  );

  it("weights assessed areas without averaging away a serious finding", () => {
    const scores = {
      ...fixtureScores(1),
      performance: { score: 2, reason: "Large imports time out." },
      correctness: { score: 2, reason: "A retry changes the result." },
    } as const;
    expect(overallRisk(scores)).toBe("medium");
    expect(
      overallRisk({
        ...fixtureScores(1),
        performance: scores.performance,
        maintainability: {
          score: 2,
          reason: "The parser test now needs a live service.",
        },
      }),
    ).toBe("low");
    expect(
      overallRisk({
        ...fixtureScores(0),
        correctness: { score: 1, reason: "A retry now needs one extra click." },
      }),
    ).toBe("low");
    expect(
      overallRisk({
        ...scores,
        performance: { score: 4, reason: "Every request can exhaust memory." },
      }),
    ).toBe("dangerous");
  });

  it("labels gaps without changing the severity or adding noise to complete reviews", () => {
    const report = {
      scores: fixtureScores(0),
      level: "ok",
      summary: "Text only.\n\nNo runtime change.",
    } as const;
    expect(queueRiskQualifier(report)).toBeUndefined();
    const scores = {
      ...fixtureScores(null),
      maintainability: report.scores.maintainability,
    };
    expect(overallRisk(scores)).toBe("ok");
    expect(queueRiskQualifier({ ...report, scores })).toBeUndefined();
    expect(queueRiskQualifier({ ...report, scores, partialDiff: true })).toBe(
      "Partial diff",
    );
    const coverage = {
      reviewed: 1,
      listed: 3,
      partialDiffs: 0,
      listTruncated: false,
    };
    const shortenedHistory = {
      ...report,
      coverage: { ...coverage, reviewed: 3, metadataPartial: true },
    };
    expect(queueRiskQualifier(shortenedHistory)).toBeUndefined();
    expect(queueRiskQualifier({ ...report, scores, coverage })).toBe(
      "2 diffs unavailable",
    );
    expect(
      queueRiskQualifier({
        ...report,
        coverage: { ...coverage, reviewed: 3, listTruncated: true },
      }),
    ).toBe("Incomplete file list");
    expect(
      queueRiskQualifier({
        ...report,
        coverage: { ...coverage, failedReviews: 1 },
      }),
    ).toBe("1 review failed");
  });

  it("rejects an incomplete or invalid scorecard and a model-selected level", () => {
    const paragraph = Array(30).fill("evidence").join(" ");
    const report = {
      summary: `${paragraph}\n\n${paragraph}`,
      scores: fixtureScores(1),
    };
    const { correctness, ...missingArea } = report.scores;
    const invalid = [
      missingArea,
      { ...report.scores, architecture: correctness, complexity: correctness },
      { ...report.scores, other: correctness },
      ...[-1, 5, 1.5, "0", "4", undefined].map((score) => ({
        ...report.scores,
        correctness: { ...correctness, score },
      })),
      { ...report.scores, correctness: { score: null, reason: " " } },
      { ...report.scores, correctness: { score: 2, reason: "x".repeat(241) } },
    ];
    for (const payload of [
      ...invalid.map((scores) => ({ ...report, scores })),
      { ...report, level: "dangerous" },
    ]) {
      expect(() =>
        parsePullReport(
          JSON.stringify(payload),
          reviewBudget("whole PR", "short"),
        ),
      ).toThrow(ReviewFormatError);
    }
  });

  it("requests the appropriate score format when a model returns a bare null", () => {
    const data = {
      summary: "Updates a fixture.\n\nOnly the label changes.",
      scores: { ...fixtureScores(0), correctness: null },
    };
    for (const scope of ["file", "commit", "whole PR"] as const) {
      const budget = reviewBudget(scope);
      expect(() =>
        scope === "file"
          ? parseFileReport(
              JSON.stringify({ ...data, findings: [] }),
              budget,
              "",
            )
          : parsePullReport(JSON.stringify(data), budget),
      ).toThrow(
        expect.objectContaining({
          correction: expect.stringContaining(
            scope === "file"
              ? "an object with score and reason for 1, 2 or null"
              : "Each area needs an object with score and reason",
          ),
        }),
      );
    }
  });

  it.each([
    ["short", 175, 250, 300],
    ["medium", 275, 350, 450],
    ["long", 475, 550, 750],
  ] as const)(
    "requires two paragraphs within the combined %s budget at every scope",
    (length, fileMax, commitMax, prMax) => {
      const words = (n: number) => Array(n).fill("changed").join(" ");
      const limits = { file: fileMax, commit: commitMax, "whole PR": prMax };
      for (const scope of ["file", "whole PR", "commit"] as const) {
        const budget = reviewBudget(scope, length);
        const max = limits[scope];
        const { instruction } = reviewPrompt(scope, budget);
        expect(instruction).toContain(`summary: at most ${max} words`);
        expect(instruction).toContain("two connected paragraphs");
        expect(instruction).not.toContain("rationale");
        const parse = (value: unknown) =>
          scope === "file"
            ? parseFileReport(JSON.stringify(value), budget, "")
            : parsePullReport(JSON.stringify(value), budget);
        const report = {
          summary: `${words(Math.floor(max / 2))}\n\n${words(Math.ceil(max / 2))}`,
          scores: fixtureScores(0),
          ...(scope === "file" && { findings: [] }),
        };
        expect(parse(report)).toEqual({
          ...report,
          level: "ok",
        });
        for (const patch of [
          { summary: " " },
          { summary: words(max) },
          { summary: `${report.summary} more` },
          { summary: `First.\n\n${"a".repeat(budget.summary.chars)}` },
          { summary: "First.\nSecond." },
          { summary: "First.\n\nSecond.\n\nThird." },
          { summary: "# Heading\n\nSecond." },
          { summary: "First.\n\n- Bullet" },
          {
            summary:
              "The label changes.\n\nHere is the implementation: `print(1)`.",
          },
          { summary: "What changed: a label.\n\nThe handler is unchanged." },
          {
            summary:
              "A label changes.\n\n**Why this rating:** Only the text changes.",
          },
          { rationale: "A separate rating explanation." },
          { extra: "Additional findings" },
          {
            scores: {
              ...report.scores,
              security: { score: 1, reason: "const label = 1;" },
            },
          },
          {
            scores: {
              ...report.scores,
              security: {
                score: 0,
                reason: "a".repeat(budget.reasonChars + 1),
              },
            },
          },
        ]) {
          expect(() => parse({ ...report, ...patch })).toThrow(
            ReviewFormatError,
          );
        }
      }
    },
  );
  it.each(["short", "medium", "long"] as const)(
    "scales %s PR and commit reviews with the same evidence and leaves file reviews unchanged",
    (length) => {
      for (const [reviewed, reviewedChangedLines, scale] of [
        [7, 149, 1],
        [8, 0, 1.5],
        [1, 150, 1.5],
        [25, 10, 2],
        [1, 600, 2],
        [1000, 100_000, 2],
      ]) {
        const evidence = {
          coverage: {
            listed: reviewed,
            reviewed,
            partialDiffs: 0,
            listTruncated: false,
          },
          reviewedChangedLines,
        };
        for (const scope of ["whole PR", "commit"] as const) {
          const base = reviewBudget(scope, length);
          const budget = reviewBudget(scope, length, evidence);
          expect(budget.summary.max).toBe(base.summary.max * scale);
          expect(budget.maxOutputTokens).toBe(base.maxOutputTokens * scale);
        }
        expect(reviewBudget("file", length, evidence)).toEqual(
          reviewBudget("file", length),
        );
      }
    },
  );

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
    expect(instruction).toContain("two connected paragraphs");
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

  it("renormalises document and configuration weights over known areas only", () => {
    const unknown = { score: null, reason: "The consumer isn't shown." };
    const low = { score: 1, reason: "Easy to recover." } as const;
    const medium = { score: 2, reason: "A workaround is needed." } as const;
    const settings = {
      validity: unknown,
      compatibility: unknown,
      exposure: medium,
      operations: low,
    };
    expect(overallRisk(settings)).toBe("medium");
    expect(
      overallRisk({ ...settings, exposure: low, operations: medium }),
    ).toBe("low");
    const guide = {
      safety: unknown,
      completeness: medium,
      clarity: low,
    };
    expect(overallRisk(guide)).toBe("medium");
    expect(overallRisk({ ...guide, completeness: low, clarity: medium })).toBe(
      "low",
    );
  });
  it("produces at most one grounded draft and none for OK or low risk", async () => {
    const engine = new CopilotService();
    for (const level of ["ok", "low"] as const)
      expect(
        await engine.draftComment(target, { ...assessment, level }),
      ).toBeNull();
    expect(
      await engine.draftComment(target, { ...assessment, reasons: [] }),
    ).toBeNull();
    expect(await engine.draftComment(target, assessment)).toEqual({
      target,
      body: expect.stringContaining(assessment.reasons[0]),
      severity: "consider",
      confidence: assessment.confidence,
      rationale: assessment.reasons[0],
    });
  });

  it("requests read access first; drafts and confirmations for another PR cannot escalate it", async () => {
    const { authorization } = setup();
    const session = await ReviewSession.open(
      target.pullRequestUrl,
      authorization,
    );
    expect(authorization.requestRead).toHaveBeenCalledWith(
      target.pullRequestUrl,
    );
    const draft = await new CopilotService().draftComment(target, assessment);
    if (!draft) throw new Error("Expected a risky draft");
    // @ts-expect-error A draft is not a human confirmation.
    await expect(session.send(draft)).rejects.toThrow("confirmation");
    await expect(
      session.send(sent("Edited", { ...target, pullRequestUrl: "another PR" })),
    ).rejects.toThrow("confirmation");
    expect(authorization.requestComment).not.toHaveBeenCalled();
  });

  it("reuses the comment grant but never a Send, even after denial", async () => {
    const { authorization, writer } = setup();
    const session = await ReviewSession.open(
      target.pullRequestUrl,
      authorization,
    );
    authorization.requestComment.mockRejectedValueOnce(
      new Error("Access declined"),
    );
    const declined = sent("Please guard concurrent writes.");
    await expect(session.send(declined)).rejects.toThrow("Access declined");
    await expect(session.send(declined)).rejects.toThrow("confirmation");
    expect(writer.postReviewComment).not.toHaveBeenCalled();
    const first = sent("Please serialize writes.");
    await session.send(first);
    await expect(
      // @ts-expect-error A copy is not a new UI confirmation, even if its text changes.
      session.send({ ...first, body: "Different text" }),
    ).rejects.toThrow("confirmation");
    const second = sent("Please bound the retry count.");
    await session.send(second);
    expect(authorization.requestComment.mock.calls).toEqual([
      [declined],
      [first],
    ]);
    expect(writer.postReviewComment.mock.calls).toEqual([[first], [second]]);
  });
});
