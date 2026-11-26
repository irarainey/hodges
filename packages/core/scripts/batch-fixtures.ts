import { createHash } from "node:crypto";
import type { CachedFileReport, PullReport } from "../src/contracts";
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
  report: Pick<PullReport, "summary" | "rationale" | "scores">,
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
    "low",
    {
      scores: {
        ...unscored,
        correctness: {
          score: 1,
          reason:
            "The label now says Full when no space remains. The changed line sets text, not a limit on saving.",
        },
      },
      summary:
        "When storage is exactly at quota, the label now says Full instead of Space available. The comparison with quotaBytes includes equality, so someone reading the label no longer sees that space is available when none remains.",
      rationale:
        "The changed line sets the label text; it does not decide whether a file can be saved. Set usage just below quotaBytes, then equal to it. The label should change from Space available to Full.",
    },
  ),
  fixture(
    "jobs/limit.ts",
    "return attempts < retryLimit;",
    "return attempts <= retryLimit;",
    ["retryLimit", "one more attempt"],
    "medium",
    {
      scores: {
        ...unscored,
        performance: {
          score: 2,
          reason: "The worker may repeat its work once more before stopping.",
        },
      },
      summary:
        "The retry predicate now permits one more attempt when the counter equals retryLimit. It used to stop at equality. Work controlled by this predicate can therefore remain eligible at a point that previously ended retries.",
      rationale:
        "The changed comparison against retryLimit makes the boundary value consequential. Exercise the predicate with the counter at the limit and then one above it; only the first of those values should now remain eligible.",
    },
  ),
  fixture(
    "ui/label.ts",
    'export const archiveLabel = "Delete";',
    'export const archiveLabel = "Archive";',
    ["archiveLabel", "visible wording"],
    "low",
    {
      scores: {
        ...unscored,
        complexity: {
          score: 1,
          reason: "The label changes without adding a decision or state.",
        },
      },
      summary:
        "The exported archiveLabel now contains Archive in place of Delete. Consumers displaying that string would show different visible wording for the action. The displayed change replaces a label rather than changing how the action itself executes.",
      rationale:
        "Only the archiveLabel string literal changes in this hunk, which limits the demonstrated impact to wording. Render the action that uses the label and confirm the text says Archive; the patch does not show any handler change.",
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
            "With two events waiting, the caller now gets the newest one first. The diff does not show what the caller does with it.",
        },
      },
      summary:
        "Calling events.pop removes the last event from the array instead of removing the first one. When the array contains distinct events at its ends, both the returned item and the remaining sequence differ from the previous behavior.",
      rationale:
        "Switching from shift to events.pop reverses which end supplies the result. Check an array with two distinguishable events and confirm the second event is returned while the first remains available for the next read.",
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
      `${entry.report.summary} ${entry.report.rationale}`.toLowerCase();
    const matches = fixtures.filter((f) =>
      f.finding.every((term) => prose.includes(term.toLowerCase())),
    );
    if (matches.some((f) => f !== own)) misattributed++;
    else if (matches.includes(own) && own.expected === entry.report.level)
      grounded++;
  }
  return { grounded, missing: changes.length - grounded, misattributed };
}
