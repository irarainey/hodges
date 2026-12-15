import {
  type OverviewSources,
  splitOverviewSummary,
} from "../../contracts/overview-sources";
import { ReviewFormatError } from "../reports/errors";
import type { overviewReceiptSource } from "../reports/input-coverage";
import { sourcePaths } from "./provenance";

export function overviewReportSources(
  summary: string,
  refs: number[][],
  source: NonNullable<ReturnType<typeof overviewReceiptSource>>,
  revision?: string,
): OverviewSources | undefined {
  let index = 0;
  const sections = splitOverviewSummary(summary).sections.map((text) => {
    const paths = new Set<string>();
    for (const line of text.split("\n")) {
      if (!line) continue;
      for (const ref of refs[index++]) {
        const input = source.inputs[ref];
        if ("review" in input || "summary" in input)
          for (const path of sourcePaths(input)) paths.add(path);
      }
    }
    return { paths: [...paths] };
  });
  if (sections.some(({ paths }) => !paths.length))
    throw new ReviewFormatError(
      "Cite the supplied evidence supporting each change section. Every change needs at least one reviewed source.",
      "missing-evidence",
    );
  return revision ? { revision, sections } : undefined;
}
