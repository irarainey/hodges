import { overallRiskScore } from "../reports/risk";
import type { ChangeEvidence, PullEvidence } from "./evidence";

export type OverviewSource = { path: string } & (
  | { text: string }
  | { opening: string; ending: string }
);

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function fit(
  path: string,
  text: string,
  budget: number,
): OverviewSource | undefined {
  const full = { path, text };
  if (bytes(full) <= budget) return full;
  // Keep the module opening (often imports or declarations) and the ending
  // (often exports or wiring) as separate literal excerpts, never as adjacent code.
  for (
    let n = Math.min(Math.floor(text.length / 2), Math.floor(budget / 2));
    n >= 32;
    n = Math.floor(n / 2)
  ) {
    const excerpts = {
      path,
      opening: text.slice(0, n).replace(/[\uD800-\uDBFF]$/u, ""),
      ending: text.slice(-n).replace(/^[\uDC00-\uDFFF]/u, ""),
    };
    if (bytes(excerpts) <= budget) return excerpts;
  }
}

export function overviewContext(
  changes: ChangeEvidence[],
  sources?: ReadonlyMap<string, string>,
) {
  if (!sources?.size) return;
  const candidates = changes
    .flatMap((change) => {
      if (!("review" in change) || change.review.context !== "whole-file")
        return [];
      const text = sources.get(change.path);
      return text
        ? [
            {
              path: change.path,
              text,
              risk: overallRiskScore(change.review.scores) ?? -1,
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        b.risk - a.risk || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
  if (!candidates.length) return;
  // When space is tight, cover different parts of the application rather
  // than spending all the source budget on siblings in the first directory.
  const folders = new Set<string>();
  const first: typeof candidates = [],
    rest: typeof candidates = [];
  for (const candidate of candidates) {
    const folder = candidate.path.slice(
      0,
      Math.max(
        candidate.path.lastIndexOf("/"),
        candidate.path.lastIndexOf("\\"),
      ) + 1,
    );
    (folders.has(folder) ? rest : first).push(candidate);
    folders.add(folder);
  }
  const ordered = first.concat(rest);
  // Leave most of the envelope for assessments and findings. Spend any
  // unused space on full files rather than shortening them unnecessarily.
  const fullBytes =
    ordered.reduce(
      (total, { path, text }) => total + bytes({ path, text }) + 1,
      0,
    ) - 1;
  return {
    reserve: Math.min(fullBytes + 64, 6000),
    attach(evidence: PullEvidence, limit: number) {
      const selected: OverviewSource[] = [];
      // Include both new field names and the largest possible count up front.
      let left =
        limit -
        bytes({
          ...evidence,
          postChangeFiles: selected,
          coverage: {
            ...evidence.coverage,
            overviewContextFiles: ordered.length,
          },
        });
      const allFit = fullBytes <= left;
      for (let i = 0; i < ordered.length && left > 0; i++) {
        const { path, text } = ordered[i];
        const separator = selected.length ? 1 : 0;
        const share =
          (allFit
            ? left
            : Math.min(
                left,
                Math.max(512, Math.floor(left / (ordered.length - i))),
              )) - separator;
        const source = fit(path, text, share);
        if (!source) continue;
        selected.push(source);
        left -= bytes(source) + separator;
      }
      if (selected.length) {
        evidence.postChangeFiles = selected;
        evidence.coverage.overviewContextFiles = selected.length;
      }
    },
  };
}
