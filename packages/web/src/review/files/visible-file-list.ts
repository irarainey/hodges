import type { FileSummary } from "@workspace/core/pull-details";
import type { FileRiskFilter } from "@workspace/core/workspace-preferences";
import { computed, type Ref } from "vue";
import {
  filterFilesByRisk,
  groupChangedFiles,
  type RankedGroup,
} from "./file-list";

type Rank = (
  files: FileSummary[],
  selected?: string,
  previous?: RankedGroup["ranked"],
) => RankedGroup["ranked"];

export function useVisibleFileList(
  files: () => FileSummary[],
  rank: Rank,
  selected: Ref<string | undefined>,
  filter: Readonly<Ref<FileRiskFilter>>,
) {
  const groups = computed(() => groupChangedFiles(files()));
  const ranked = computed<RankedGroup[]>((previous) =>
    groups.value.map(({ label, files }) => ({
      label,
      ranked: rank(
        files,
        selected.value,
        previous?.find((group) => group.label === label)?.ranked,
      ),
    })),
  );
  const matchingGroups = computed(() =>
    filterFilesByRisk(ranked.value, filter.value),
  );
  const matchCount = computed(() =>
    matchingGroups.value.reduce((sum, group) => sum + group.ranked.length, 0),
  );
  const visibleFile = computed({
    get: () =>
      filter.value === "all" ||
      matchingGroups.value.some((group) =>
        group.ranked.some(({ file }) => file.path === selected.value),
      )
        ? selected.value
        : undefined,
    set: (path: string | undefined) => {
      selected.value = path;
    },
  });
  return { matchingGroups, matchCount, visibleFile };
}
