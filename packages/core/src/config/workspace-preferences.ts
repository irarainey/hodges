import type { CacheScope } from "../cache/sqlite-store";
import {
  defaultReviewConcurrency,
  defaultReviewLength,
  type ReviewLength,
} from "../contracts/review-options";
import { parseRepository } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import {
  validateReviewLength,
  validateReviewModelProfile,
} from "../review/models/policy";
import { riskLevelLabels } from "../review/reports/risk";
import { validatedConcurrency } from "../review/scheduler";
import {
  type PullFileFilter,
  readFileRiskFilters,
  updateFileRiskFilters,
} from "./file-risk-filters";
import {
  changeSavedRepository,
  requireSavedRepository,
  type SavedRepositoryChange,
} from "./saved-repositories";

export { type FileRiskFilter, fileRiskOptions } from "./file-risk-filters";

export const modelProviders = [
  "github",
  "openai",
  "anthropic",
  "azure",
] as const;
type ModelProvider = (typeof modelProviders)[number];
export const maxReviewGuidanceChars = 2000;
export const pullRefreshIntervals = [1, 5, 10, 20, 30] as const;
const displayAndReviewSwitches = [
  "diagnosticLogging",
  "autoRefreshPulls",
  "autoLoadDescriptionImages",
  "showInlineComments",
  "autoSummarise",
  "autoReviewNewHead",
  "autoReviewDescription",
] as const;
export const riskFilterOptions = [
  ...Object.values(riskLevelLabels),
  "Not reviewed",
  "Partially reviewed",
] as const;
export type PullFilterTag =
  | { field: "author" | "title"; value: string }
  | { field: "number"; value: number }
  | { field: "risk"; value: (typeof riskFilterOptions)[number] }
  | { field: "approval"; value: "Approved" | "Unapproved" }
  | { field: "state"; value: "Draft" | "Not draft" };
export interface PullSort {
  field: "age" | "updated" | "risk" | "author" | "approvals";
  direction: "ascending" | "descending";
}
export const defaultPullSort = {
  field: "age",
  direction: "ascending",
} as const satisfies PullSort;
export interface WorkspacePreferences {
  diagnosticLogging: boolean;
  repositories: string[];
  pullFilters: Record<string, PullFilterTag[]>;
  fileRiskFilters: PullFileFilter[];
  pullSorts: Record<string, PullSort>;
  selectedRepository: string | null;
  models: Partial<Record<ModelProvider, string>>;
  reviewLength: ReviewLength;
  reviewGuidance: string;
  concurrentReviews: number;
  autoRefreshPulls: boolean;
  pullTimestamp: "opened" | "updated";
  pullOpenedFormat: "relative" | "date-time";
  autoLoadDescriptionImages: boolean;
  showInlineComments: boolean;
  pullRefreshMinutes: (typeof pullRefreshIntervals)[number];
  autoSummarise: boolean;
  autoReviewNewHead: boolean;
  autoReviewDescription: boolean;
}
export type PreferenceChanges = Partial<
  Omit<
    WorkspacePreferences,
    "models" | "repositories" | "pullFilters" | "pullSorts" | "fileRiskFilters"
  >
> & {
  repositoryFilters?: { url: string; tags: PullFilterTag[] };
  fileRiskFilter?: PullFileFilter;
  repositorySort?: { url: string; sort: PullSort };
  models?: Partial<Record<ModelProvider, string | null>>;
  repository?: SavedRepositoryChange;
};
export type PreferenceUpdate =
  | { changes: PreferenceChanges }
  | { import: WorkspacePreferences };

export function defaultPreferences(): WorkspacePreferences {
  return {
    diagnosticLogging: false,
    repositories: [],
    pullFilters: {},
    fileRiskFilters: [],
    pullSorts: {},
    selectedRepository: null,
    models: {},
    reviewLength: defaultReviewLength,
    reviewGuidance: "",
    concurrentReviews: defaultReviewConcurrency,
    autoRefreshPulls: true,
    pullTimestamp: "opened",
    pullOpenedFormat: "relative",
    autoLoadDescriptionImages: true,
    showInlineComments: true,
    pullRefreshMinutes: 5,
    autoSummarise: true,
    autoReviewNewHead: true,
    autoReviewDescription: true,
  };
}

function invalid(): never {
  throw new RepositoryError("Invalid workspace preferences.");
}
function record(
  input: unknown,
  keys: readonly string[],
): input is Record<string, unknown> {
  return (
    !!input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).every((key) => keys.includes(key))
  );
}
function apply(
  current: WorkspacePreferences,
  input: unknown,
  importing: boolean,
) {
  if (
    !record(input, [
      ...displayAndReviewSwitches,
      "models",
      "reviewLength",
      "reviewGuidance",
      "concurrentReviews",
      "pullTimestamp",
      "pullOpenedFormat",
      "pullRefreshMinutes",
      ...(importing ? ["autoReviewCommits"] : []),
      "selectedRepository",
      importing ? "repositories" : "repository",
      importing ? "pullFilters" : "repositoryFilters",
      importing ? "pullSorts" : "repositorySort",
      importing ? "fileRiskFilters" : "fileRiskFilter",
    ])
  )
    return invalid();
  // Later preferences have defaults so profiles written by older hosts still load.
  const requiredOnImport = [
    "repositories",
    "models",
    "reviewLength",
    "concurrentReviews",
    "autoSummarise",
  ];
  if (importing && !requiredOnImport.every((key) => Object.hasOwn(input, key)))
    return invalid();
  const next = {
    ...current,
    models: { ...current.models },
    pullFilters: { ...current.pullFilters },
    pullSorts: { ...current.pullSorts },
  };
  if ("repositories" in input) {
    if (!Array.isArray(input.repositories) || input.repositories.length > 512)
      return invalid();
    next.repositories = [
      ...new Set(input.repositories.map((url) => parseRepository(url).url)),
    ];
  }
  if ("repository" in input) {
    const change = input.repository;
    if (!record(change, ["action", "url", "target"])) return invalid();
    changeSavedRepository(next, change);
  }
  function setFilters(repository: unknown, tags: unknown) {
    const url = requireSavedRepository(next.repositories, repository);
    if (!Array.isArray(tags) || tags.length > 64)
      throw new RepositoryError("Use at most 64 filters per repository.");
    if (!tags.length) delete next.pullFilters[url];
    else
      next.pullFilters[url] = tags.map((tag): PullFilterTag => {
        if (!record(tag, ["field", "value"])) return invalid();
        const { field, value } = tag;
        if (field === "risk") {
          const option = riskFilterOptions.find((label) => label === value);
          if (!option) return invalid();
          return { field, value: option };
        }
        if (field === "author" || field === "title") {
          if (typeof value !== "string" || !value.trim() || value.length > 1024)
            throw new RepositoryError(
              "Filter text must be between 1 and 1024 characters.",
            );
          return { field, value };
        }
        if (
          field === "number" &&
          typeof value === "number" &&
          Number.isSafeInteger(value) &&
          value > 0
        )
          return { field, value };
        if (
          field === "approval" &&
          (value === "Approved" || value === "Unapproved")
        )
          return { field, value };
        if (field === "state" && (value === "Draft" || value === "Not draft"))
          return { field, value };
        return invalid();
      });
  }
  if ("pullFilters" in input) {
    if (!record(input.pullFilters, next.repositories)) return invalid();
    for (const [url, tags] of Object.entries(input.pullFilters))
      setFilters(url, tags);
  }
  if ("repositoryFilters" in input) {
    if (!record(input.repositoryFilters, ["url", "tags"])) return invalid();
    setFilters(input.repositoryFilters.url, input.repositoryFilters.tags);
  }
  if ("fileRiskFilters" in input)
    next.fileRiskFilters = readFileRiskFilters(
      input.fileRiskFilters,
      next.repositories,
    );
  if ("fileRiskFilter" in input)
    next.fileRiskFilters = updateFileRiskFilters(
      next.fileRiskFilters,
      input.fileRiskFilter,
      next.repositories,
    );
  function setSort(repository: unknown, sort: unknown) {
    const url = requireSavedRepository(next.repositories, repository);
    if (!record(sort, ["field", "direction"])) return invalid();
    const { field, direction } = sort;
    if (
      (field !== "age" &&
        field !== "updated" &&
        field !== "risk" &&
        field !== "author" &&
        field !== "approvals") ||
      (direction !== "ascending" && direction !== "descending")
    )
      return invalid();
    next.pullSorts[url] = { field, direction };
  }
  if ("pullSorts" in input) {
    if (!record(input.pullSorts, next.repositories)) return invalid();
    for (const [url, sort] of Object.entries(input.pullSorts))
      setSort(url, sort);
  }
  if ("repositorySort" in input) {
    if (!record(input.repositorySort, ["url", "sort"])) return invalid();
    setSort(input.repositorySort.url, input.repositorySort.sort);
  }
  if ("selectedRepository" in input) {
    const url = input.selectedRepository;
    next.selectedRepository = url === null ? null : parseRepository(url).url;
    if (
      !importing &&
      next.selectedRepository &&
      !next.repositories.includes(next.selectedRepository)
    )
      throw new RepositoryError(
        "That repository is no longer in the workspace.",
      );
  }
  if (
    !next.selectedRepository ||
    !next.repositories.includes(next.selectedRepository)
  )
    next.selectedRepository = next.repositories[0] ?? null;
  if ("models" in input) {
    if (!record(input.models, modelProviders)) return invalid();
    for (const provider of modelProviders) {
      if (!Object.hasOwn(input.models, provider)) continue;
      const model = input.models[provider];
      if (model === null) delete next.models[provider];
      else if (typeof model === "string")
        next.models[provider] = validateReviewModelProfile(model);
      else return invalid();
    }
  }
  if ("reviewLength" in input)
    next.reviewLength = validateReviewLength(input.reviewLength);
  if ("reviewGuidance" in input) {
    if (
      typeof input.reviewGuidance !== "string" ||
      input.reviewGuidance.length > maxReviewGuidanceChars
    )
      throw new RepositoryError(
        `Review guidance must be text of at most ${maxReviewGuidanceChars} characters.`,
      );
    next.reviewGuidance = input.reviewGuidance.trim();
  }
  if ("concurrentReviews" in input) {
    next.concurrentReviews = validatedConcurrency(input.concurrentReviews);
  }
  if ("pullRefreshMinutes" in input) {
    const minutes = pullRefreshIntervals.find(
      (n) => n === input.pullRefreshMinutes,
    );
    if (minutes === undefined) return invalid();
    next.pullRefreshMinutes = minutes;
  }
  if ("pullTimestamp" in input) {
    if (input.pullTimestamp !== "opened" && input.pullTimestamp !== "updated")
      return invalid();
    next.pullTimestamp = input.pullTimestamp;
  }
  if ("pullOpenedFormat" in input) {
    if (
      input.pullOpenedFormat !== "relative" &&
      input.pullOpenedFormat !== "date-time"
    )
      return invalid();
    next.pullOpenedFormat = input.pullOpenedFormat;
  }
  for (const key of displayAndReviewSwitches) {
    if (!(key in input)) continue;
    if (typeof input[key] !== "boolean") return invalid();
    next[key] = input[key];
  }
  return next;
}

export function validateWorkspacePreferences(value: unknown) {
  return apply(defaultPreferences(), value, true);
}

// This dedicated scope contains one bounded record and is never cleared with grants or reviews.
export function workspacePreferences(
  scope: CacheScope,
  expiresAt = Number.MAX_SAFE_INTEGER,
) {
  // Request and stream logging can check consent without loading repository URLs,
  // review guidance or filters. This flag and the rest of the profile commit together.
  const diagnosticsEnabled = () =>
    scope.has("workspace", "diagnostics", "enabled");
  function write({ diagnosticLogging, ...value }: WorkspacePreferences) {
    scope.transaction(() => {
      scope.set("workspace", "preferences", "v1", value, expiresAt);
      if (diagnosticLogging)
        scope.set("workspace", "diagnostics", "enabled", true, expiresAt);
      else scope.delete("workspace", "diagnostics", "enabled");
    });
  }
  const read = (renew = false) => {
    const raw = scope.get<unknown>("workspace", "preferences", "v1");
    const saved = raw === undefined ? null : validateWorkspacePreferences(raw);
    if (saved) saved.diagnosticLogging = diagnosticsEnabled();
    if (saved && renew) write(saved);
    return saved;
  };
  return {
    read,
    diagnosticsEnabled,
    update(input: unknown) {
      return scope.transaction(() => {
        const current = read();
        if (
          !record(input, ["import", "changes"]) ||
          Object.keys(input).length !== 1
        )
          return invalid();
        if ("import" in input && current) return current;
        const next = apply(
          current ?? defaultPreferences(),
          "import" in input ? input.import : input.changes,
          "import" in input,
        );
        write(next);
        return next;
      });
    },
  };
}
