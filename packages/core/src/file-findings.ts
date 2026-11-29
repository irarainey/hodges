import {
  type FileReviewProfile,
  type FileRiskArea,
  type RiskScores,
  scorecardProfile,
  scorecards,
} from "./risk";

type FileAreas = (typeof scorecards)[FileReviewProfile];

export const findingKindLabels = {
  failure: "Task failure",
  incorrect: "Wrong result",
  loss: "Data loss",
  access: "Access or disclosure",
  compatibility: "Broken compatibility",
  resources: "Resource exhaustion or slowdown",
  guidance: "Misleading guidance",
} as const;

export interface FileFinding {
  area: FileRiskArea;
  kind: keyof typeof findingKindLabels;
  side: "before" | "after";
  startLine: number;
  endLine: number;
  comment: string;
}
export const maxFindingChars = 96;

// Both wire formats identify the scorecard area before validating the line.
export function withinFileFindingLimit(findings: readonly unknown[]) {
  if (findings.length !== 4) return findings.length <= 3;
  const areas = new Set(
    findings.flatMap((f) =>
      f && typeof f === "object" && "area" in f ? [f.area] : [],
    ),
  );
  return areas.size === 4;
}

function hasFindingShape(
  value: unknown,
  areas: FileAreas,
): value is FileFinding {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 6)
    return false;
  return (
    "area" in value &&
    typeof value.area === "string" &&
    Object.hasOwn(areas, value.area) &&
    "kind" in value &&
    typeof value.kind === "string" &&
    Object.hasOwn(findingKindLabels, value.kind) &&
    "side" in value &&
    (value.side === "before" || value.side === "after") &&
    "startLine" in value &&
    typeof value.startLine === "number" &&
    Number.isSafeInteger(value.startLine) &&
    value.startLine >= 1 &&
    "endLine" in value &&
    typeof value.endLine === "number" &&
    Number.isSafeInteger(value.endLine) &&
    value.endLine >= value.startLine &&
    value.endLine - value.startLine < 12 &&
    "comment" in value &&
    typeof value.comment === "string" &&
    !!value.comment.trim() &&
    value.comment.length <= maxFindingChars &&
    !/[\r\n]/u.test(value.comment)
  );
}

export function isFileFinding(
  value: unknown,
  scores: RiskScores,
): value is FileFinding {
  const profile = scorecardProfile(scores);
  return (
    profile !== "mixed" &&
    hasFindingShape(value, scorecards[profile]) &&
    Object.entries(scores).some(
      ([key, { score }]) => key === value.area && (score === 3 || score === 4),
    )
  );
}

// A signed source range encodes the side and both endpoints.
export function readFinding(value: unknown, areas: FileAreas) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 4 ||
    !("line" in value) ||
    typeof value.line !== "string" ||
    !("area" in value) ||
    !("kind" in value)
  )
    return;
  const match = /^([+-])([1-9]\d*)(?::([1-9]\d*))?$/u.exec(value.line);
  if (!match || match[0] !== value.line) return;
  const finding = {
    area: value.area,
    kind: value.kind,
    comment:
      match[1] === "+"
        ? "comment" in value && value.comment
        : "removal" in value && value.removal,
    side: match[1] === "+" ? "after" : "before",
    startLine: Number(match[2]),
    endLine: Number(match[3] ?? match[2]),
  };
  if (hasFindingShape(finding, areas))
    return { ...finding, comment: finding.comment.trim() };
}
