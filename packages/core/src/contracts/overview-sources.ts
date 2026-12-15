import { isChangedFilePath } from "../pulls/changed-file-path";
import { isOverviewCountNotice } from "../review/reports/overview-opening";

export interface OverviewSources {
  revision: string;
  sections: { paths: string[] }[];
}

export function splitOverviewSummary(summary: string) {
  const sections = summary.split(/(?=^### )/mu);
  const opening =
    sections.length > 1 && isOverviewCountNotice(sections[0].trim())
      ? sections.shift()
      : undefined;
  return { opening, sections };
}

export function isOverviewSources(
  value: unknown,
  summary: string,
): value is OverviewSources {
  if (!value || typeof value !== "object") return false;
  const { revision, sections } = value as Record<string, unknown>;
  return (
    typeof revision === "string" &&
    revision.length > 0 &&
    revision.length <= 4096 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(revision) &&
    Array.isArray(sections) &&
    sections.length === splitOverviewSummary(summary).sections.length &&
    sections.every(
      (section) =>
        section &&
        typeof section === "object" &&
        Array.isArray(section.paths) &&
        section.paths.length > 0 &&
        section.paths.every(isChangedFilePath) &&
        new Set(section.paths).size === section.paths.length,
    )
  );
}
