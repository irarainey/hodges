import type { ApiClient, ReviewLength } from "@workspace/core/contracts";
import {
  type PullFeedback,
  type PullSummary,
  type PullVersions,
  RepositoryAccessError,
  validatePage,
} from "@workspace/core/repositories";
import { riskLevelLabels } from "@workspace/core/risk";
import type { PullFilterTag } from "@workspace/core/workspace-preferences";
import { computed, ref, shallowRef } from "vue";
import { webActivity } from "../api/activity";
import type { PullReviewState } from "./pull-reviews";
import { queueAssessment } from "./queue-assessments";

export function commentCountLabel(count?: number) {
  return count === undefined
    ? "Comments"
    : `${count} ${count === 1 ? "comment" : "comments"}`;
}

const queueStatusDurationMs = 3_500;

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

type Change = "New PR" | "New commits" | "Updated";

function difference(
  before: PullSummary,
  after: PullSummary,
): Change | undefined {
  if (
    before.headCommit &&
    after.headCommit &&
    before.headCommit !== after.headCommit
  )
    return "New commits";
  if (
    before.version !== after.version ||
    before.title !== after.title ||
    before.source !== after.source ||
    before.target !== after.target ||
    before.author !== after.author ||
    (before.comparison &&
      "ahead" in before.comparison &&
      after.comparison &&
      "ahead" in after.comparison &&
      (before.comparison.ahead !== after.comparison.ahead ||
        before.comparison.behind !== after.comparison.behind))
  )
    return "Updated";
}

export function createPullQueue(
  api: Pick<ApiClient, "listPullRequests" | "getOpenPull">,
  url: string,
  model: string | undefined,
  length: ReviewLength,
  changed: (number: number, current?: PullSummary, change?: Change) => void,
  filters: {
    read: () => PullFilterTag[];
    save: (tags: PullFilterTag[]) => Promise<void>;
  },
  selected?: () => PullSummary | undefined,
  reviewState?: (number: number) => PullReviewState | undefined,
) {
  const items = shallowRef<PullSummary[]>([]);
  function applyFeedback(
    original: PullSummary,
    feedback: PullFeedback & PullVersions,
  ) {
    if (!items.value.includes(original)) return;
    items.value = items.value.map((pr) =>
      pr === original
        ? {
            ...pr,
            ...(feedback.version === pr.version &&
              feedback.descriptionVersion && {
                descriptionVersion: feedback.descriptionVersion,
              }),
            approvedByMe: feedback.approvedByMe,
            approvalCount: feedback.approvalCount,
            hasComments: feedback.hasComments,
            commentCount: feedback.commentCount,
          }
        : pr,
    );
  }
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
        group.some((tag) => matchesTag(pr, tag, reviewState)),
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
      finish("failed");
    } finally {
      savingFilters.value = false;
    }
  }
  const badges = shallowRef(new Map<number, Change>());
  const busy = ref<"all" | "poll" | number>();
  const notice = ref<{ text: string; number?: number }>();
  const error = ref<{ message: string; reconnect: boolean; number?: number }>();
  let disposed = false;
  let initialized = false;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function dismissNotice() {
    clearTimeout(noticeTimer);
    noticeTimer = undefined;
    notice.value = undefined;
  }

  async function refresh(number?: number, poll?: AbortSignal) {
    if (disposed || poll?.aborted || busy.value !== undefined) return;
    busy.value = poll ? "poll" : (number ?? "all");
    dismissNotice();
    error.value = undefined;
    try {
      const before = new Map(items.value.map((pr) => [pr.number, pr]));
      const next =
        number === undefined ? new Map<number, PullSummary>() : new Map(before);
      if (number === undefined) {
        for (let page = 1; ; page++) {
          const data = await api.listPullRequests(
            url,
            validatePage(page),
            model,
            length,
          );
          if (disposed || poll?.aborted) return;
          const size = next.size;
          for (const pr of data.items) next.set(pr.number, pr);
          if (!initialized && !before.size && page === 1 && data.more)
            items.value = [...next.values()];
          if (!data.more) break;
          if (size === next.size)
            throw new Error(
              "The repository service returned the same page twice. The pull request list couldn’t be refreshed.",
            );
        }
      } else {
        const current = await api.getOpenPull(url, number, model, length);
        if (current) next.set(number, current);
        else next.delete(number);
      }
      if (disposed || poll?.aborted) return;
      let open = selected?.();
      if (number === undefined) {
        // Pages can skip a moving PR and can truncate its Azure description.
        const checked = new Set<number>();
        while (
          open &&
          (!next.has(open.number) || open.descriptionVersion) &&
          !checked.has(open.number)
        ) {
          const id = open.number;
          checked.add(id);
          const current = await api.getOpenPull(url, id, model, length);
          if (disposed || poll?.aborted) return;
          if (current) next.set(id, current);
          else next.delete(id);
          open = selected?.();
        }
      }
      // The pane can outlive the queue when review settings change.
      if (open && !before.has(open.number)) before.set(open.number, open);
      if (initialized || before.size || number !== undefined) {
        const labels =
          number === undefined
            ? new Map<number, Change>()
            : new Map(badges.value);
        let added = 0,
          updated = 0,
          closed = 0;
        for (const id of number === undefined
          ? new Set([...before.keys(), ...next.keys()])
          : [number]) {
          const old = before.get(id),
            pr = next.get(id);
          labels.delete(id);
          if (!pr) {
            closed++;
            changed(id);
          } else if (!old) {
            if (initialized) {
              added++;
              labels.set(id, "New PR");
            }
          } else {
            const previousDescription =
              (open?.number === id && open.descriptionVersion) ||
              old.descriptionVersion;
            const change =
              difference(old, pr) ??
              (pr.descriptionVersion &&
              previousDescription &&
              pr.descriptionVersion !== previousDescription
                ? "Updated"
                : undefined);
            if (
              number === undefined &&
              !pr.descriptionVersion &&
              old.descriptionVersion &&
              old.version === pr.version
            )
              next.set(id, {
                ...pr,
                descriptionVersion: old.descriptionVersion,
              });
            if (
              change ||
              old.draft !== pr.draft ||
              old.approvedByMe !== pr.approvedByMe ||
              old.approvalCount !== pr.approvalCount ||
              (old.hasComments !== undefined &&
                pr.hasComments !== undefined &&
                old.hasComments !== pr.hasComments) ||
              (old.hasConflicts === true) !== (pr.hasConflicts === true)
            ) {
              updated++;
              labels.set(id, change ?? "Updated");
              if (change) changed(id, pr, change);
            }
          }
        }
        badges.value = labels;
        if (number === undefined) {
          if (!poll || added || updated || closed)
            notice.value = {
              text: `${added} new, ${updated} updated, ${closed} closed.`,
            };
        } else {
          const status = closed
            ? "Closed"
            : (labels.get(number) ??
              (next.get(number)?.headCommit
                ? "No changes"
                : "Source commit unavailable"));
          notice.value = { number, text: `${status}.` };
        }
        if (notice.value)
          noticeTimer = setTimeout(dismissNotice, queueStatusDurationMs);
      }
      items.value = [...next.values()];
      if (number === undefined) initialized = true;
    } catch (cause) {
      if (!disposed && !poll?.aborted)
        error.value = {
          message:
            cause instanceof Error
              ? cause.message
              : "Could not refresh pull requests.",
          reconnect: cause instanceof RepositoryAccessError,
          number,
        };
    } finally {
      if (!disposed) busy.value = undefined;
    }
  }
  return {
    items,
    filteredItems,
    applyFeedback,
    tags,
    setTags,
    savingFilters,
    filterError,
    badges,
    busy,
    notice,
    error,
    refresh,
    dismissNotice,
    dispose: () => {
      disposed = true;
      dismissNotice();
    },
  };
}
