import { createHash } from "node:crypto";
import {
  overallRisk,
  riskLevelsAscending,
  scorecardAreas,
} from "../reports/risk";
import type {
  ChangeEvidence,
  Coverage,
  DigestFinding,
  PullEvidence,
  Severity,
} from "./evidence";
import { pathChangeCounts } from "./moves";
import { withSourcePaths } from "./provenance";

export const jsonBytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value));

export function appendWithinBudget(evidence: PullEvidence, limit: number) {
  let bytes = jsonBytes(evidence);
  return (change: PullEvidence["changes"][number]) => {
    const extra = jsonBytes(change) + Number(evidence.changes.length > 0);
    if (bytes + extra > limit) return false;
    evidence.changes.push(change);
    bytes += extra;
    return true;
  };
}

export function excerpt(text: string, chars: number) {
  if (text.length <= chars) return text;
  return `${text.slice(0, chars - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}

export function displayPath(path: string) {
  if (path.length <= 160) return path;
  const id = createHash("sha256")
    .update(path, "utf16le")
    .digest("hex")
    .slice(0, 16);
  return `${excerpt(path, 60)}[${id}]…${path.slice(-80).replace(/^[\uDC00-\uDFFF]/u, "")}`;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function digestRow(change: ChangeEvidence): DigestFinding {
  return withSourcePaths(digestDetails(change), [change.path]);
}

function digestDetails(change: ChangeEvidence): DigestFinding {
  const file = {
    path: displayPath(change.path),
    status: excerpt(change.status, 32),
    ...(change.previousPath && {
      previousPath: displayPath(change.previousPath),
    }),
    ...(change.matchingTextPath && {
      matchingTextPath: displayPath(change.matchingTextPath),
    }),
  };
  if ("unavailable" in change)
    return {
      ...file,
      severity: "unavailable",
      unavailable: excerpt(change.unavailable, 160),
    };
  if ("reviewFailed" in change)
    return {
      ...file,
      severity: "failed",
      ...(change.partial && { partial: true }),
    };
  const { scores, summary, findings } = change.review;
  const areas = scorecardAreas(scores).sort(
    (x, y) =>
      (y.score ?? -1) - (x.score ?? -1) ||
      y.weight - x.weight ||
      compare(x.key, y.key),
  );
  return {
    ...file,
    severity: overallRisk(scores),
    ...(change.partial && { partial: true }),
    summary: excerpt(summary, 200),
    // Routine edits need only their description. Keep serious consequences once,
    // preferring specific line comments over repeating the same score reason.
    ...((areas[0].score === null || areas[0].score >= 2) && {
      findings: areas
        .filter(({ score }, index) => !index || (score ?? -1) >= 3)
        .flatMap(({ key: area, score, reason }) => {
          const notes = findings.filter((f) => f.area === area);
          return notes.length
            ? notes.map(({ kind, side, startLine, endLine, comment }) => ({
                area,
                kind,
                score,
                reason: comment,
                side,
                startLine,
                endLine,
              }))
            : [{ area, score, reason: excerpt(reason, 240) }];
        }),
    }),
  };
}

export function digest(
  evidence: PullEvidence,
  changes: ChangeEvidence[],
  limit: number,
) {
  evidence.changes = [];
  evidence.partial = true;
  const { title, description } = evidence;
  // Leave room for findings even if nearly every metadata character expands
  // to a six-byte JSON escape.
  if (
    title !== undefined &&
    description !== undefined &&
    jsonBytes([title, description]) > 8_000
  ) {
    evidence.title = excerpt(title, 128);
    evidence.description = excerpt(description, 720);
    if (title !== evidence.title || description !== evidence.description)
      evidence.coverage.metadataPartial = true;
  }
  const counts: NonNullable<Coverage["digest"]> = {
    bySeverity: {},
    omittedFileDetails: changes.length,
  };
  evidence.coverage.digest = counts;
  const tiers: Severity[] = [...riskLevelsAscending].reverse();
  tiers.push("unrated", "unavailable", "failed");
  const buckets = new Map<Severity, { row: DigestFinding; turn: number }[]>();
  const turns = new Map<string, number>();
  const files = changes.map((change) => ({
    path: change.path,
    row: digestRow(change),
    summary: "review" in change ? change.review.summary : undefined,
  }));
  files.sort(
    (a, b) =>
      compare(a.path, b.path) ||
      compare(JSON.stringify(a.row), JSON.stringify(b.row)),
  );
  // Reserve a little of the digest for orientation: a handful of blockers
  // may not represent where most of a large change actually happened.
  const folders = new Map<
    string,
    { folder: string; files: number; example: DigestFinding }
  >();
  const pathChanges = pathChangeCounts(changes);
  if (pathChanges) evidence.pathChanges = pathChanges;
  for (const { path, row } of files) {
    const segments = path.split(/[\\/]/u, 3);
    const folder =
      segments.length === 1 ? "(root)" : segments.slice(0, -1).join("/");
    const group = folders.get(folder);
    if (group) {
      group.files++;
      if (!group.example.summary && row.summary) group.example = row;
    } else folders.set(folder, { folder, files: 1, example: row });
    counts.bySeverity[row.severity] =
      (counts.bySeverity[row.severity] ?? 0) + 1;
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    const directory = slash < 0 ? "" : displayPath(path.slice(0, slash));
    const lane = JSON.stringify([
      row.severity,
      directory,
      row.findings?.[0]?.area,
    ]);
    const turn = turns.get(lane) ?? 0;
    turns.set(lane, turn + 1);
    const bucket = buckets.get(row.severity) ?? [];
    bucket.push({ row, turn });
    buckets.set(row.severity, bucket);
  }
  const ranked = tiers.flatMap((severity) => {
    const bucket = buckets.get(severity);
    // Stable sort interleaves directories/leading concerns, then full paths.
    if (!bucket) return [];
    bucket.sort((a, b) => a.turn - b.turn);
    if (
      evidence.scope !== "whole PR" ||
      (severity !== "ok" && severity !== "low")
    )
      return [bucket];
    // Repeated routine edits should not crowd a different change out of a PR overview.
    const seen = new Set<string>();
    const first = [],
      repeated = [];
    for (const entry of bucket) {
      const summary = entry.row.summary;
      if (summary && seen.has(summary)) repeated.push(entry);
      else first.push(entry);
      if (summary) seen.add(summary);
    }
    return [first.concat(repeated)];
  });
  const largest = [...folders.values()]
    .sort((a, b) => b.files - a.files || compare(a.folder, b.folder))
    .slice(0, 6);
  evidence.largestFolders = largest.map(({ folder, files }) => ({
    folder: displayPath(folder),
    files,
  }));
  const seriousFiles =
    (counts.bySeverity.risky ?? 0) + (counts.bySeverity.dangerous ?? 0);
  if (evidence.scope === "whole PR" && seriousFiles)
    counts.omittedSeriousFiles = seriousFiles;
  const append = appendWithinBudget(evidence, limit);
  // Every grouped file already contributed its explanation. Bound the second
  // copy of routine examples; serious findings still get the remaining space.
  let routineBytes = evidence.groupOutcomes ? 6_000 : Infinity;
  const included = new Set<DigestFinding>();
  function include(row: DigestFinding) {
    if (included.has(row)) return;
    const bytes =
      Number.isFinite(routineBytes) &&
      (row.severity === "ok" || row.severity === "low")
        ? jsonBytes(row) + 1
        : 0;
    if (bytes <= routineBytes && append(row)) {
      routineBytes -= bytes;
      included.add(row);
      counts.omittedFileDetails--;
      if (
        counts.omittedSeriousFiles &&
        (row.severity === "risky" || row.severity === "dangerous")
      )
        counts.omittedSeriousFiles--;
    }
  }
  // First give each observed severity a representative, then spend the
  // remaining space on the highest-risk files. Omitted counts only shrink.
  for (const bucket of ranked) include(bucket[0].row);
  for (const { example } of largest) include(example);
  for (const bucket of ranked)
    for (let i = 1; i < bucket.length; i++) include(bucket[i].row);
  if (!counts.omittedSeriousFiles) delete counts.omittedSeriousFiles;
  // When the patches, rather than the file explanations, forced a digest,
  // give the overview the complete summaries without displacing any finding.
  if (
    evidence.scope === "whole PR" &&
    !evidence.groupOutcomes &&
    !counts.omittedFileDetails
  ) {
    let remaining = limit - jsonBytes(evidence);
    for (const { row, summary } of files) {
      if (!summary || row.summary === summary) continue;
      if (summary.length > limit) return evidence;
      remaining -= jsonBytes(summary) - jsonBytes(row.summary);
      if (remaining < 0) return evidence;
    }
    for (const { row, summary } of files) if (summary) row.summary = summary;
  }
  return evidence;
}
