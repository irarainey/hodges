import { createHash } from "node:crypto";
import type { CachedFileReport, FileReport } from "../src/contracts";
import type { FilePatch } from "../src/file-change";
import type { RiskLevel } from "../src/risk";

const noContext = {
  score: null,
  reason: "The one-line fixture does not show the surrounding code.",
};
const unscored = {
  architecture: noContext,
  security: noContext,
  maintainability: noContext,
  performance: noContext,
  complexity: noContext,
  correctness: noContext,
};

function fixture(
  path: string,
  before: string,
  after: string,
  finding: string[],
  expected: RiskLevel,
  report: Pick<FileReport, "summary" | "findings" | "scores">,
) {
  const patch = `@@ -1 +1 @@\n-${before}\n+${after}`;
  const change: FilePatch = {
    kind: "patch",
    path,
    status: "modified",
    partial: false,
    patch,
    fingerprint: createHash("sha256")
      .update(JSON.stringify([path, patch]))
      .digest("hex"),
  };
  return { change, evidence: `+${after}`, finding, expected, report };
}

// The first pair intentionally shares a basename. Ground truth is a distinct
// identifier AND its behavioral consequence, not merely a filename or rating.
export const fixtures = [
  fixture(
    "storage/limit.ts",
    'quotaLabel.textContent = usedBytes > quotaBytes ? "Full" : "Space available";',
    'quotaLabel.textContent = usedBytes >= quotaBytes ? "Full" : "Space available";',
    ["quotaBytes", "exactly at quota"],
    "ok",
    {
      scores: {
        ...unscored,
        correctness: {
          score: 0,
          reason: "The label says Full at quota; saving itself is unchanged.",
        },
      },
      summary:
        "The label shows Full when usedBytes is exactly at quota.\n\nThe comparison now includes equality with quotaBytes; only the label changes.",
      findings: [],
    },
  ),
  fixture(
    "jobs/limit.ts",
    "return attempts < retryLimit;",
    "return attempts <= retryLimit;",
    ["retryLimit", "one more attempt"],
    "low",
    {
      scores: {
        ...unscored,
        performance: {
          score: 1,
          reason: "The worker may repeat its work once more before stopping.",
        },
      },
      summary:
        "A job gets one more attempt.\n\nThe worker now retries when the counter equals retryLimit, rather than stopping at that point.",
      findings: [],
    },
  ),
  fixture(
    "ui/label.ts",
    'export const archiveLabel = "Delete";',
    'export const archiveLabel = "Archive";',
    ["archiveLabel", "visible wording"],
    "ok",
    {
      scores: {
        ...unscored,
        complexity: {
          score: 0,
          reason: "The label changes without adding a decision or state.",
        },
      },
      summary:
        "The archiveLabel changes visible wording from Delete to Archive.\n\nThe diff changes the label, not the operation behind it.",
      findings: [],
    },
  ),
  fixture(
    "events/order.ts",
    "return events.shift();",
    "return events.pop();",
    ["events.pop", "last event"],
    "medium",
    {
      scores: {
        ...unscored,
        architecture: {
          score: 2,
          reason:
            "With two events waiting, the caller now receives the newest first.",
        },
      },
      summary:
        "Calling events.pop returns the last event.\n\nWith two events waiting, the newer one is now handled before the older one.",
      findings: [],
    },
  ),
] as const;

export function score(
  changes: readonly FilePatch[],
  reports: readonly CachedFileReport[],
) {
  let grounded = 0;
  let misattributed = 0;
  for (const change of changes) {
    const own = fixtures.find((f) => f.change.path === change.path);
    const entry = reports.find(
      (r) => r.path === change.path && r.fingerprint === change.fingerprint,
    );
    if (!own || !entry) continue;
    const prose =
      `${entry.report.summary} ${entry.report.findings.map((f) => f.comment).join(" ")}`.toLowerCase();
    const matches = fixtures.filter((f) =>
      f.finding.every((term) => prose.includes(term.toLowerCase())),
    );
    if (matches.some((f) => f !== own)) misattributed++;
    else if (matches.includes(own) && own.expected === entry.report.level)
      grounded++;
  }
  return { grounded, missing: changes.length - grounded, misattributed };
}
