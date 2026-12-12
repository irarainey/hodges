import { validatePullNumber } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { riskLevelLabels, riskLevelsAscending } from "../review/reports/risk";
import { requireSavedRepository } from "./saved-repositories";

export const fileRiskOptions = {
  exact: [
    { value: "all", label: "All files" },
    ...riskLevelsAscending.map((level) => ({
      value: level,
      label: riskLevelLabels[level],
    })),
    { value: "unrated", label: "Not rated" },
    { value: "unreviewed", label: "Not reviewed" },
  ],
  minimum: riskLevelsAscending.map((level) => ({
    value: `${level}+` as const,
    label: riskLevelLabels[level],
  })),
} as const;
const allOptions = [...fileRiskOptions.exact, ...fileRiskOptions.minimum];
export type FileRiskFilter = (typeof allOptions)[number]["value"];
export interface PullFileFilter {
  url: string;
  number: number;
  filter: FileRiskFilter;
}

const maxSavedFilters = 1024;
function readFilter(input: unknown, repositories: string[]): PullFileFilter {
  if (
    !input ||
    typeof input !== "object" ||
    !("url" in input) ||
    !("number" in input) ||
    !("filter" in input) ||
    Object.keys(input).length !== 3
  )
    throw new RepositoryError("Invalid file risk filter.");
  const option = allOptions.find(({ value }) => value === input.filter);
  if (!option) throw new RepositoryError("Invalid file risk filter.");
  return {
    url: requireSavedRepository(repositories, input.url),
    number: validatePullNumber(input.number),
    filter: option.value,
  };
}

export function readFileRiskFilters(input: unknown, repositories: string[]) {
  if (!Array.isArray(input) || input.length > maxSavedFilters)
    throw new RepositoryError("Invalid saved file risk filters.");
  return input.map((value) => readFilter(value, repositories));
}

export function updateFileRiskFilters(
  current: PullFileFilter[],
  input: unknown,
  repositories: string[],
) {
  const next = readFilter(input, repositories);
  const others = current.filter(
    ({ url, number }) => url !== next.url || number !== next.number,
  );
  if (next.filter === "all") return others;
  if (others.length >= maxSavedFilters)
    throw new RepositoryError(
      "The workspace has too many saved file risk filters.",
    );
  return [...others, next];
}
