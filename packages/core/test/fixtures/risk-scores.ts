import type { CodeScores, RiskScore } from "../../src/review/reports/risk";

export function fixtureScores(score: RiskScore | null): CodeScores {
  const area = { score, reason: "Fixture evidence." };
  return {
    security: area,
    maintainability: area,
    performance: area,
    correctness: area,
  };
}
