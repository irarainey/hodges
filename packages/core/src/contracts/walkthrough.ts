import { isGitObjectId } from "../repository/object-id";
import { isReviewProse } from "../review/reports/prose";

export interface WalkthroughStep {
  title: string;
  explanation: string;
  path: string;
  side: "before" | "after" | "context" | "source" | "unchanged";
  line: number;
  summaryLine?: number;
}

export interface Walkthrough {
  head: string;
  revision: string;
  steps: WalkthroughStep[];
  gap?: string;
}

// Both tips matter: retargeting can move a Before line without a new commit
// on the source branch. An iteration number alone doesn't identify the code.
export function walkthroughComparison(head: unknown, revision: unknown) {
  if (!isGitObjectId(head) || typeof revision !== "string") return;
  const pair = /^\["([a-f\d]{40})","[a-f\d]{40}"\]$/iu.exec(revision);
  if (pair?.[1].toLowerCase() === head.toLowerCase()) return { head, revision };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= limit &&
    value === value.trim() &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) &&
    isReviewProse(value)
  );
}

function step(value: unknown, summary?: unknown): value is WalkthroughStep {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      ["title", "explanation", "path", "side", "line", "summaryLine"].includes(
        key,
      ),
    ) &&
    text(value.title, 80) &&
    text(value.explanation, 320) &&
    typeof value.path === "string" &&
    value.path.length <= 4096 &&
    !/[\\\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value.path) &&
    value.path
      .replace(/^\//, "")
      .split("/")
      .every((part) => part && part !== "." && part !== "..") &&
    (value.side === "before" ||
      value.side === "after" ||
      value.side === "context" ||
      value.side === "source" ||
      value.side === "unchanged") &&
    typeof value.line === "number" &&
    Number.isSafeInteger(value.line) &&
    value.line > 0 &&
    (value.summaryLine === undefined ||
      (typeof value.summaryLine === "number" &&
        Number.isSafeInteger(value.summaryLine) &&
        value.summaryLine >= 0 &&
        typeof summary === "string" &&
        value.summaryLine <
          summary.split(/\r?\n/u).filter((s) => s.trim()).length))
  );
}

export function isWalkthrough(
  value: unknown,
  summary?: unknown,
): value is Walkthrough {
  if (
    !record(value) ||
    !walkthroughComparison(value.head, value.revision) ||
    !Object.keys(value).every((key) =>
      ["head", "revision", "steps", "gap"].includes(key),
    ) ||
    (value.gap !== undefined && !text(value.gap, 240))
  )
    return false;
  const steps = value.steps;
  return (
    Array.isArray(steps) &&
    steps.length >= 2 &&
    steps.length <= 4 &&
    steps.every((s) => step(s, summary)) &&
    steps.some((s) => s.side === "before" || s.side === "after") &&
    new Set(steps.map((s) => s.path)).size >= 2 &&
    new Set(steps.map((s) => JSON.stringify([s.path, s.side, s.line]))).size ===
      steps.length
  );
}
