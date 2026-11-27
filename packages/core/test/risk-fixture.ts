import type { CodeScores, RiskScore } from "../src/risk";

export function fixtureScores(score: RiskScore | null): CodeScores {
  const area = { score, reason: "Fixture evidence." };
  return {
    security: area,
    maintainability: area,
    performance: area,
    correctness: area,
  };
}
