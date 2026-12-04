import type { PullSummary } from "@workspace/core/repositories";
import { riskLevelsAscending } from "@workspace/core/risk";
import {
  defaultPullSort,
  type PullSort,
} from "@workspace/core/workspace-preferences";
import { computed, ref } from "vue";
import { webActivity } from "../../api/activity";
import type { queueAssessment } from "./queue-assessments";

export const pullSortOptions = {
  age: {
    label: "Time open",
    ascending: "Newest first",
    descending: "Oldest first",
  },
  updated: {
    label: "Last updated",
    ascending: "Most recent first",
    descending: "Least recent first",
  },
  risk: {
    label: "Risk",
    ascending: "Lowest first",
    descending: "Highest first",
  },
  author: { label: "Author", ascending: "A to Z", descending: "Z to A" },
  approvals: {
    label: "Approvals",
    ascending: "Fewest first",
    descending: "Most first",
  },
} satisfies Record<
  PullSort["field"],
  { label: string } & Record<PullSort["direction"], string>
>;
type Assessment = ReturnType<typeof queueAssessment>;
const authors = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

function numericValue(
  field: Exclude<PullSort["field"], "author">,
  pr: PullSummary,
  level: Assessment["level"],
) {
  switch (field) {
    case "age":
      // A newer timestamp means less time open; no clock or rounded age is needed.
      return pr.openedAt === undefined ? undefined : -pr.openedAt;
    case "updated": {
      const time = pr.updatedAt ?? pr.headCommittedAt;
      return time === undefined ? undefined : -time;
    }
    case "risk":
      return level && level !== "unrated"
        ? riskLevelsAscending.indexOf(level)
        : undefined;
    case "approvals":
      return (
        pr.approvalCount ??
        pr.minimumApprovals ??
        (pr.approvedByMe ? 1 : undefined)
      );
  }
}

export function usePullListSort(
  items: () => readonly PullSummary[],
  assess: (pr: PullSummary) => Assessment,
  settings: {
    read: () => PullSort | undefined;
    save: (sort: PullSort) => Promise<void>;
  },
) {
  const saving = ref(false);
  const error = ref("");
  const selection = computed(() => settings.read() ?? defaultPullSort);
  async function setSort(next: PullSort) {
    const finish = webActivity("sortPullList");
    saving.value = true;
    error.value = "";
    try {
      await settings.save(next);
      finish("completed");
    } catch (cause) {
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not save the sort order. Try again.";
      finish("failed", undefined, cause);
    } finally {
      saving.value = false;
    }
  }
  const rows = computed(() => {
    const { field: by, direction } = selection.value;
    const sign = direction === "ascending" ? 1 : -1;
    return items()
      .map((pr) => ({ pr, assessment: assess(pr) }))
      .sort((a, b) => {
        if (by === "author")
          return sign * authors.compare(a.pr.author, b.pr.author);
        const left = numericValue(by, a.pr, a.assessment.level);
        const right = numericValue(by, b.pr, b.assessment.level);
        if (left === undefined || right === undefined)
          return Number(left === undefined) - Number(right === undefined);
        return sign * (left - right);
      });
  });
  return { selection, setSort, saving, error, rows };
}
