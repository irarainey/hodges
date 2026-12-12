import { expect, it } from "vitest";
import { reviewBudget } from "../../../src/contracts/api";
import { parsePullReport } from "../../../src/review/reports/parse";
import {
  highestReviewLevel,
  overallRisk,
  queueRiskQualifier,
  scorecards,
} from "../../../src/review/reports/risk";
import { fixtureScores } from "../../fixtures/risk-scores";

it("shows the highest completed rating without treating missing or unrated reviews as OK", () => {
  expect(highestReviewLevel([undefined])).toBeUndefined();
  expect(highestReviewLevel(["unrated", undefined])).toBe("unrated");
  expect(highestReviewLevel(["unrated", "ok"])).toBe("ok");
  expect(highestReviewLevel(["medium", "risky", "low", undefined])).toBe(
    "risky",
  );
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
          JSON.stringify({ changeCount: 1, ...report }),
          reviewBudget("whole PR", "short"),
        ),
      ).toEqual({ ...report, level, changeCount: 1 });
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
  expect(overallRisk({ ...settings, exposure: low, operations: medium })).toBe(
    "low",
  );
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
