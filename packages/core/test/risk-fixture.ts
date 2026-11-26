import type { CodeScores, RiskScore } from "../src/risk";

export function fixtureScores(score: RiskScore | null): CodeScores {
  const area = { score, reason: "Fixture evidence." };
  return {
    architecture: area,
    security: area,
    maintainability: area,
    performance: area,
    complexity: area,
    correctness: area,
  };
}
