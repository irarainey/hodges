import type { PullSummary } from "@workspace/core/repositories";
import { riskLevelLabels } from "@workspace/core/risk";
import type { PullFilterTag } from "@workspace/core/workspace-preferences";
import { computed, type Ref, ref } from "vue";
import { webActivity } from "../../api/activity";
import type { PullReviewState } from "../overview/pull-reviews";
import { queueAssessment } from "./queue-assessments";

function matchesTag(
  pr: PullSummary,
  tag: PullFilterTag,
  reviewState?: (number: number) => PullReviewState | undefined,
) {
  switch (tag.field) {
    case "risk": {
      const state = reviewState?.(pr.number);
      const { level } = queueAssessment(pr, state);
      if (level) return tag.value === riskLevelLabels[level];
      if (state?.phase || state?.error) return false;
      return (
        tag.value ===
        (pr.partiallyReviewed || state?.partial
          ? "Partially reviewed"
          : "Not reviewed")
      );
    }
    case "author":
      return pr.author === tag.value;
    case "number":
      return pr.number === tag.value;
    case "state":
      return (pr.draft === true) === (tag.value === "Draft");
    case "approval":
      return (pr.approvedByMe === true) === (tag.value === "Approved");
    case "title":
      return pr.title.toLowerCase().includes(tag.value.toLowerCase());
  }
}
export interface QueueFilterSettings {
  read: () => PullFilterTag[];
  save: (tags: PullFilterTag[]) => Promise<void>;
}
export function createQueueFilters(
  items: Ref<PullSummary[]>,
  filters: QueueFilterSettings,
  reviewState?: (number: number) => PullReviewState | undefined,
  isPreview?: (number: number) => boolean,
) {
  const tags = computed(filters.read);
  const savingFilters = ref(false);
  const filterError = ref("");
  const filteredItems = computed(() => {
    if (!tags.value.length) return items.value;
    const groups = Array.from(
      new Set(tags.value.map((tag) => tag.field)),
      (field) => tags.value.filter((tag) => tag.field === field),
    );
    return items.value.filter((pr) =>
      groups.every((group) =>
        group.some(
          (tag) =>
            !(
              isPreview?.(pr.number) &&
              (tag.field === "risk" || tag.field === "approval")
            ) && matchesTag(pr, tag, reviewState),
        ),
      ),
    );
  });
  async function setTags(next: PullFilterTag[]) {
    const finish = webActivity("filterPullQueue");
    savingFilters.value = true;
    filterError.value = "";
    try {
      await filters.save(next.map((tag) => ({ ...tag })));
      finish("completed");
    } catch (cause) {
      filterError.value =
        cause instanceof Error
          ? cause.message
          : "Could not save filters. Try again.";
      finish("failed", undefined, cause);
    } finally {
      savingFilters.value = false;
    }
  }
  return { filteredItems, tags, setTags, savingFilters, filterError };
}
