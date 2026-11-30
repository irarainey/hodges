import type { ApiClient, ReviewLength } from "@workspace/core/contracts";
import {
  type PullFeedback,
  type PullSummary,
  RepositoryAccessError,
  validatePage,
} from "@workspace/core/repositories";
import { computed, ref, shallowRef } from "vue";
import { webActivity } from "../api/activity";

export type PullFilterTag =
  | { field: "author" | "title"; value: string }
  | { field: "number"; value: number }
  | { field: "approval"; value: "Approved" | "Unapproved" }
  | { field: "state"; value: "Draft" | "Not draft" };

function matchesTag(pr: PullSummary, tag: PullFilterTag) {
  switch (tag.field) {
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
  changed: (number: number, current?: PullSummary) => void,
) {
  const items = shallowRef<PullSummary[]>([]);
  function applyFeedback(original: PullSummary, feedback: PullFeedback) {
    if (!items.value.includes(original)) return;
    items.value = items.value.map((pr) =>
      pr === original
        ? {
            ...pr,
            approvedByMe: feedback.approvedByMe,
            hasComments: feedback.hasComments,
          }
        : pr,
    );
  }
  const tags = shallowRef<PullFilterTag[]>([]);
  const filteredItems = computed(() => {
    if (!tags.value.length) return items.value;
    const groups = Array.from(
      new Set(tags.value.map((tag) => tag.field)),
      (field) => tags.value.filter((tag) => tag.field === field),
    );
    return items.value.filter((pr) =>
      groups.every((group) => group.some((tag) => matchesTag(pr, tag))),
    );
  });
  function setTags(next: PullFilterTag[]) {
    const finish = webActivity("filterPullQueue");
    tags.value = next;
    finish("completed");
  }
  const badges = shallowRef(new Map<number, Change>());
  const busy = ref<"all" | number>();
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

  async function refresh(number?: number, openNumber?: number) {
    if (disposed || busy.value !== undefined) return;
    busy.value = number ?? "all";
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
          if (disposed) return;
          const size = next.size;
          for (const pr of data.items) {
            const old = before.get(pr.number);
            next.set(
              pr.number,
              old?.hasComments !== undefined && old.version === pr.version
                ? { ...pr, hasComments: old.hasComments }
                : pr,
            );
          }
          if (!initialized && !before.size && page === 1 && data.more)
            items.value = [...next.values()];
          if (!data.more) break;
          if (size === next.size)
            throw new Error(
              "The repository service returned the same page twice. The pull request list couldn’t be refreshed.",
            );
        }
      }
      const detail =
        number ??
        (openNumber !== undefined && next.has(openNumber)
          ? openNumber
          : undefined);
      if (detail !== undefined) {
        const current = await api.getOpenPull(url, detail, model, length);
        if (current) next.set(detail, current);
        else next.delete(detail);
      }
      if (disposed) return;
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
            const change = difference(old, pr);
            if (
              change ||
              old.draft !== pr.draft ||
              old.approvedByMe !== pr.approvedByMe ||
              (old.hasComments !== undefined &&
                pr.hasComments !== undefined &&
                old.hasComments !== pr.hasComments) ||
              (old.hasConflicts === true) !== (pr.hasConflicts === true)
            ) {
              updated++;
              labels.set(id, change ?? "Updated");
              if (change) changed(id, pr);
            }
          }
        }
        badges.value = labels;
        if (number === undefined) {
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
        noticeTimer = setTimeout(dismissNotice, 3_500);
      }
      items.value = [...next.values()];
      if (number === undefined) initialized = true;
    } catch (cause) {
      if (!disposed)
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
