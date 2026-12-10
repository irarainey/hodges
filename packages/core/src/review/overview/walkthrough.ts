import {
  isWalkthrough,
  type WalkthroughStep,
} from "../../contracts/walkthrough";
import { anchoredDiffExcerpt } from "../../diff/lines";
import type { FindingCheck } from "../../diff/patch";
import { recordHandledException } from "../../observability/host-diagnostics";
import type { PullDetails } from "../../pulls/context";
import { ReviewFormatError } from "../reports/errors";
import type { ChangeEvidence, PullEvidence } from "./evidence";
import { jsonBytes } from "./evidence-digest";

// Reuse only source already checked at this head. A truncated file listing
// cannot establish that a path was unchanged, nor can a renamed-away path.
export function addUnchangedSources(
  evidence: PullEvidence,
  details: PullDetails,
  changes: ChangeEvidence[],
  checked: ReadonlyMap<string, FindingCheck["related"]> | undefined,
  limit: number,
) {
  if (!evidence.comparison || !checked?.size || details.files.truncated) return;
  const clean = (path: string) => path.replace(/^\//, "");
  const seen = new Set(
    details.files.items.flatMap((f) => [
      clean(f.path),
      clean(f.previousPath ?? f.path),
    ]),
  );
  const sources: NonNullable<PullEvidence["unchangedSources"]> = [];
  let room = Math.min(
    2400,
    limit - jsonBytes({ ...evidence, unchangedSources: sources }),
  );
  for (const change of changes) {
    if (!("review" in change) || change.review.findingCheck !== "related")
      continue;
    for (const source of checked.get(change.path) ?? []) {
      if (sources.length === 2 || room < 80) break;
      if (source.partial || seen.has(clean(source.path))) continue;
      const end = source.text.lastIndexOf("\n", 1200);
      const text =
        source.text.length <= 1200
          ? source.text
          : end < 0
            ? ""
            : source.text.slice(0, end);
      const item = { path: source.path, text };
      const bytes = jsonBytes(item) + Number(sources.length > 0);
      if (!text.trim() || bytes > room) continue;
      sources.push(item);
      seen.add(clean(source.path));
      room -= bytes;
    }
  }
  if (sources.length) evidence.unchangedSources = sources;
}

// Give a summary-only overview a few real locations without evicting any
// assessments or increasing its evidence budget. Never join separate hunks.
export function addWalkthroughPatches(
  evidence: PullEvidence,
  changes: ChangeEvidence[],
  limit: number,
) {
  if (!evidence.comparison || !evidence.coverage.digest) return;
  const samples: NonNullable<PullEvidence["walkthroughPatches"]> = [];
  let room = Math.min(
    4800,
    limit - jsonBytes({ ...evidence, walkthroughPatches: samples }),
  );
  for (const change of changes) {
    if (room < 100 || samples.length === 6) break;
    if (!("patch" in change)) continue;
    const hunk = /^@@ [^\n]*\n(?:[ +-][^\n]*(?:\n|$)){1,12}/m.exec(
      change.patch,
    )?.[0];
    if (!hunk) continue;
    const rows = hunk.split("\n");
    // Clip only at complete rows; never present a shortened line as code.
    while (rows.length && rows.join("\n").length > 1000) rows.pop();
    const patch = rows.join("\n");
    if (!/^[+-]/m.test(patch)) continue;
    const sample = { path: change.path, patch };
    const size = jsonBytes(sample) + Number(samples.length > 0);
    if (size > room) continue;
    samples.push(sample);
    room -= size;
  }
  if (samples.length) evidence.walkthroughPatches = samples;
}

function anchored(step: WalkthroughStep, evidence: PullEvidence) {
  if (step.side === "unchanged") {
    const source = evidence.unchangedSources?.find((s) => s.path === step.path);
    return !!source?.text.split("\n")[step.line - 1]?.trim();
  }
  if (step.side === "source") {
    const source = evidence.postChangeFiles?.find((s) => s.path === step.path);
    if (!source) return false;
    // A clipped ending has no absolute line offset. The final opening line
    // may itself be clipped, so only accept complete lines in the opening.
    const lines =
      "text" in source
        ? source.text.split("\n")
        : source.opening.split("\n").slice(0, -1);
    return !!lines[step.line - 1]?.trim();
  }
  const raw = evidence.changes.find(
    (c) => c.path === step.path && "patch" in c,
  );
  const patch =
    raw && "patch" in raw
      ? raw.patch
      : evidence.walkthroughPatches?.find((c) => c.path === step.path)?.patch;
  return !!patch && !!anchoredDiffExcerpt(patch, step.side, step.line);
}

export function readWalkthrough(
  value: unknown,
  evidence: PullEvidence,
  summary: string,
) {
  if (value == null) return;
  if (
    evidence.comparison &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const candidate = { ...value, ...evidence.comparison };
    if (
      isWalkthrough(candidate, summary) &&
      candidate.steps.every((s) => anchored(s, evidence)) &&
      !candidate.steps.every((s) => summary.includes(s.explanation))
    )
      return candidate;
  }
  // An optional bad citation must not discard an otherwise valid overview.
  recordHandledException(
    "model-format",
    new ReviewFormatError("Unsupported walkthrough."),
  );
}
