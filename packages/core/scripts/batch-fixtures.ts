import { createHash } from "node:crypto";
import type { CachedFileReport, PullReport } from "../src/contracts";
import type { FilePatch } from "../src/file-change";

function fixture(
  path: string,
  before: string,
  after: string,
  finding: string[],
  report: Omit<PullReport, "model" | "coverage">,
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
  return { change, evidence: `+${after}`, finding, report };
}

// The first pair intentionally shares a basename. Ground truth is a distinct
// identifier AND its behavioral consequence, not merely a filename or rating.
export const fixtures = [
  fixture(
    "storage/limit.ts",
    "return usedBytes > quotaBytes;",
    "return usedBytes >= quotaBytes;",
    ["quotaBytes", "exactly at quota"],
    {
      level: "risky",
      summary:
        "The size check now reports a limit when usedBytes is exactly at quota, whereas it previously required a value above quotaBytes. A caller testing equality therefore sees the same result as one that already exceeds the limit.",
      rationale:
        "Equality with quotaBytes changes the result of this comparison even when there is no overage. Check values just below, equal to, and just above the quota; the latter two should now return true.",
    },
  ),
  fixture(
    "jobs/limit.ts",
    "return attempts < retryLimit;",
    "return attempts <= retryLimit;",
    ["retryLimit", "one more attempt"],
    {
      level: "risky",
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
    {
      level: "low",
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
    {
      level: "risky",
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
    else if (matches.includes(own) && own.report.level === entry.report.level)
      grounded++;
  }
  return { grounded, missing: changes.length - grounded, misattributed };
}
