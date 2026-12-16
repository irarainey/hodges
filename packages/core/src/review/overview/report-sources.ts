import {
  maxSourceSteps,
  type OverviewSources,
  type OverviewStep,
  sourceExcerpt,
  splitOverviewSummary,
  validSourceStep,
} from "../../contracts/overview-sources";
import { sourceBlocks } from "../../diff/lines";
import { incompleteHunk } from "../../diff/preview";
import { ReviewFormatError } from "../reports/errors";
import type { overviewReceiptSource } from "../reports/input-coverage";
import type { ChangeEvidence } from "./evidence";
import { sourcePaths } from "./provenance";

type Receipt = NonNullable<ReturnType<typeof overviewReceiptSource>>;

// A grouped overview may see only summaries. A file-wide anchor cannot
// distinguish between different behaviours that cite the same file.
export function resolveSourceLocations(
  sources: OverviewSources,
  changes: ChangeEvidence[],
) {
  const files = new Map(
    changes
      .filter((change) => "review" in change)
      .map((change) => [change.path, change]),
  );
  const cited = new Set<string>();
  const shared = new Set<string>();
  for (const section of sources.sections) {
    for (const path of section.paths) {
      if (cited.has(path)) shared.add(path);
      cited.add(path);
    }
  }
  const locations = new Map<string, { hunk?: string; line?: string }>();
  function fileLocation(path: string) {
    if (locations.has(path)) return locations.get(path);
    const file = files.get(path);
    if (!file?.patch) return;
    const line = shared.has(path) ? undefined : file.review.sourceLine;
    const complete =
      !file.partial &&
      file.fullChangedLines === undefined &&
      !incompleteHunk(file.patch);
    if (!line && !complete) return;
    const blocks = sourceBlocks(file.patch);
    const target = line && blocks.locate(undefined, line);
    const location = target
      ? { hunk: target.header, line }
      : { hunk: complete ? blocks.only : undefined };
    locations.set(path, location);
    return location;
  }
  return {
    revision: sources.revision,
    sections: sources.sections.map((section) => {
      const paths = new Set(section.paths);
      const seen = new Set<string>();
      const steps: OverviewStep[] = [];
      const planned = section.steps ?? [];
      const covered = new Set(planned.map((step) => step.path));
      const remaining: OverviewStep[] = section.paths
        .filter((path) => !covered.has(path))
        .slice(0, maxSourceSteps - planned.length)
        .flatMap((path) => {
          const label = sourceExcerpt(files.get(path)?.review.summary);
          return label ? [{ path, label }] : [];
        });
      for (const candidate of [...planned, ...remaining]) {
        const step = { ...candidate };
        if (!step.line) {
          const location = fileLocation(step.path);
          if (location && (!step.hunk || step.hunk === location.hunk))
            Object.assign(step, location);
        }
        if (validSourceStep(step, paths, seen)) steps.push(step);
      }
      return steps.some((step) => step.hunk)
        ? { paths: section.paths, steps }
        : section;
    }),
  };
}

function sectionSteps(
  raw: unknown,
  cited: Set<number>,
  source: Receipt,
  paths: Set<string>,
) {
  const steps: OverviewStep[] = [];
  if (!Array.isArray(raw) || raw.length > maxSourceSteps) return steps;
  const seen = new Set<string>();
  const blocks = new Map<number, ReturnType<typeof sourceBlocks>>();
  for (const row of raw) {
    if (!row || !cited.has(row.input)) continue;
    const input = source.inputs[row.input];
    const members = sourcePaths(input);
    // A group with several files doesn't identify which one supports a step.
    if (members.length !== 1) continue;
    const step: OverviewStep = { path: members[0], label: row.label };
    if (row.hunk !== undefined || row.line !== undefined) {
      if (!("patch" in input)) continue;
      let file = blocks.get(row.input);
      if (!file) {
        file = sourceBlocks(input.patch);
        blocks.set(row.input, file);
      }
      const target = file.locate(row.hunk, row.line);
      if (target) {
        step.hunk = target.header;
        if (target.range) step.line = row.line;
      } else if (file.locate(row.hunk)) step.hunk = row.hunk;
      else continue;
    }
    if (validSourceStep(step, paths, seen)) steps.push(step);
  }
  return steps;
}

export function overviewReportSources(
  summary: string,
  refs: number[][],
  source: Receipt,
  revision?: string,
  sourceSteps?: unknown,
): OverviewSources | undefined {
  let index = 0;
  const parts = splitOverviewSummary(summary).sections;
  const plans =
    Array.isArray(sourceSteps) && sourceSteps.length === parts.length
      ? sourceSteps
      : [];
  const sections = parts.map((text, section) => {
    const paths = new Set<string>();
    const cited = new Set<number>();
    for (const line of text.split("\n")) {
      if (!line) continue;
      for (const ref of refs[index++]) {
        const input = source.inputs[ref];
        if ("review" in input || "summary" in input) {
          cited.add(ref);
          for (const path of sourcePaths(input)) paths.add(path);
        }
      }
    }
    const steps = sectionSteps(plans[section], cited, source, paths);
    return { paths: [...paths], ...(steps.length && { steps }) };
  });
  if (sections.some(({ paths }) => !paths.length))
    throw new ReviewFormatError(
      "Cite the supplied evidence supporting each change section. Every change needs at least one reviewed source.",
      "missing-evidence",
    );
  return revision ? { revision, sections } : undefined;
}
