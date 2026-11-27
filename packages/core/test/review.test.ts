import { describe, expect, it, vi } from "vitest";
import { reviewBudget } from "../src/contracts";
import { CopilotService } from "../src/copilot";
import { reviewPrompt } from "../src/prompts";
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
  documentAreaLabels,
  fileReviewProfile,
  overallRisk,
  riskAreaLabels,
  riskQualifier,
  scorecardAreas,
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
        "The diff updates deployment settings without identifying their consumer.",
      rationale: "Check which service reads the settings before deployment.",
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
      for (const area of Object.keys(riskAreaLabels)) {
        const scores = {
          ...fixtureScores(null),
          [area]: { score, reason: "Evidence for this finding." },
        };
        const report = { summary: paragraph, rationale: paragraph, scores };
        expect(
          parsePullReport(
            JSON.stringify(report),
            reviewBudget("whole PR", "short"),
          ),
        ).toEqual({ ...report, level });
      }
    },
  );

  it("takes the highest supported severity without adding tied findings together", () => {
    const scores = {
      ...fixtureScores(1),
      security: { score: 2, reason: "A permission check moved." },
      correctness: { score: 2, reason: "A retry changes the result." },
    } as const;
    expect(overallRisk(scores)).toBe("medium");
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
      summary: "Text only.",
      rationale: "No runtime change.",
    } as const;
    expect(riskQualifier(report)).toBeUndefined();
    const scores = {
      ...fixtureScores(null),
      complexity: report.scores.complexity,
    };
    expect(overallRisk(scores)).toBe("ok");
    expect(riskQualifier({ ...report, scores })).toBe("1 of 6 areas scored");
    expect(riskQualifier({ ...report, scores }, "queue")).toBeUndefined();
    expect(riskQualifier({ ...report, scores, partialDiff: true })).toBe(
      "Partial diff",
    );
    const coverage = {
      reviewed: 1,
      listed: 3,
      partialDiffs: 0,
      listTruncated: false,
    };
    expect(riskQualifier({ ...report, scores, coverage })).toBe(
      "2 diffs unavailable",
    );
    expect(riskQualifier({ ...report, scores, coverage }, "queue")).toBe(
      "2 diffs unavailable",
    );
    expect(
      riskQualifier({
        ...report,
        coverage: { ...coverage, reviewed: 3, listTruncated: true },
      }),
    ).toBe("Incomplete file list");
    expect(
      riskQualifier({ ...report, coverage: { ...coverage, failedReviews: 1 } }),
    ).toBe("1 review failed");
  });

  it("rejects an incomplete or invalid scorecard and a model-selected level", () => {
    const paragraph = Array(30).fill("evidence").join(" ");
    const report = {
      summary: paragraph,
      rationale: paragraph,
      scores: fixtureScores(1),
    };
    const { correctness, ...missingArea } = report.scores;
    const invalid = [
      missingArea,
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

  it.each([
    ["short", 18, 90, 40],
    ["medium", 28, 140, 60],
    ["long", 42, 210, 90],
  ] as const)(
    "expands only the final PR summary for the %s template",
    (length, fileSummary, pullSummary, pullRationale) => {
      const words = (n: number) => Array(n).fill("changed").join(" ");
      for (const scope of ["file", "whole PR"] as const) {
        const budget = reviewBudget(scope, length);
        const summaryMax = scope === "whole PR" ? pullSummary : fileSummary;
        const { instruction } = reviewPrompt(scope, budget);
        expect(instruction).toContain(`summary: at most ${summaryMax} words`);
        if (scope === "file") {
          const report = {
            summary: words(fileSummary),
            scores: fixtureScores(0),
            findings: [],
          };
          expect(
            parseFileReport(JSON.stringify(report), budget, "").summary,
          ).toBe(report.summary);
          expect(() =>
            parseFileReport(
              JSON.stringify({ ...report, summary: words(fileSummary + 1) }),
              budget,
              "",
            ),
          ).toThrow(ReviewFormatError);
          expect(instruction).not.toContain("rationale");
          continue;
        }
        const max = pullRationale;
        expect(instruction).toContain(`rationale: at most ${max} words`);
        const report = {
          summary: "Corrects a typo in the label.",
          scores: fixtureScores(0),
          rationale: "Only the text changes; the button still saves.",
        };
        expect(parsePullReport(JSON.stringify(report), budget)).toEqual({
          ...report,
          level: "ok",
        });
        const longest = {
          ...report,
          summary: words(summaryMax),
          rationale: words(max),
        };
        expect(parsePullReport(JSON.stringify(longest), budget)).toEqual({
          ...longest,
          level: "ok",
        });
        for (const patch of [
          { summary: " " },
          { rationale: "" },
          { summary: words(summaryMax + 1) },
          { rationale: words(max + 1) },
          { summary: "# Heading" },
          { rationale: words(max).replace(" ", "\n") },
          { extra: "Additional findings" },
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
          expect(() =>
            parsePullReport(JSON.stringify({ ...report, ...patch }), budget),
          ).toThrow();
        }
      }
    },
  );
  it("scores prose by consequences for a reader without accepting a code scorecard in its place", () => {
    for (const path of [
      "README",
      "Guides/SETUP.MD",
      "docs/guide.rst",
      "notes.txt",
    ])
      expect(fileReviewProfile(path)).toBe("document");
    for (const path of [
      "README.ts",
      "requirements-dev.txt",
      "requirements/prod.txt",
      "CMakeLists.txt",
      "config.yaml",
      "app.mdx",
    ])
      expect(fileReviewProfile(path)).toBe("code");
    const budget = reviewBudget("file");
    const { instruction } = reviewPrompt("file", budget, "document");
    expect(instruction).toContain("Safety of guidance");
    expect(instruction).not.toContain('"performance"');
    const scores = Object.fromEntries(
      Object.keys(documentAreaLabels).map((key) => [
        key,
        {
          score: null,
          reason: "The changed line doesn't show the rest of the procedure.",
        },
      ]),
    );
    const json = JSON.stringify({
      summary: "The guide skips the backup.",
      findings: [
        {
          area: "safety",
          kind: "loss",
          line: "-1",
          comment: "Without a backup, readers cannot restore a failed upgrade.",
        },
      ],
      scores: { ...scores, safety: 3 },
    });
    const patch = "@@ -1 +0,0 @@\n-Back up the data first.";
    const result = parseFileReport(json, budget, patch, "document");
    expect(result.level).toBe("risky");
    expect(riskQualifier(result)).toBe("1 of 4 areas scored");
    expect(scorecardAreas(result.scores).map((area) => area.label)).toEqual(
      Object.values(documentAreaLabels),
    );
    expect(() => parseFileReport(json, budget, patch, "code")).toThrow(
      ReviewFormatError,
    );
    expect(() =>
      parseFileReport(
        JSON.stringify({
          summary: "Edit",
          findings: [],
          scores: fixtureScores(0),
        }),
        budget,
        patch,
        "document",
      ),
    ).toThrow(ReviewFormatError);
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
