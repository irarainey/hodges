import type { ApiClient, ReviewLength } from "@workspace/core/contracts";
import {
  type PullFeedback,
  type PullSummary,
  type PullVersions,
  RepositoryAccessError,
  RepositoryRateLimitError,
  validatePage,
} from "@workspace/core/repositories";
import { computed, ref, shallowRef } from "vue";
import { requestTerms } from "../../repository/provider-presentation";
import type { PullReviewState } from "../overview/pull-reviews";
import type { createCommentUpdates } from "./comment-updates";
import { createQueueFilters, type QueueFilterSettings } from "./filters";

export function commentCountLabel(count?: number) {
  return count === undefined
    ? "Comments"
    : `${count} ${count === 1 ? "comment" : "comments"}`;
}

const queueStatusDurationMs = 3_500;

type Change = "New PR" | "New MR" | "New commits" | "Updated";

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
  filters: QueueFilterSettings,
  selected?: () => PullSummary | undefined,
  reviewState?: (number: number) => PullReviewState | undefined,
  comments?: ReturnType<typeof createCommentUpdates>,
  branchUpdates?: {
    refreshHeads(signal: AbortSignal): Promise<void> | undefined;
    cooldown: { retryAt: number };
  },
) {
  const cooldown = branchUpdates?.cooldown ?? { retryAt: 0 };
  const terms = requestTerms(url);
  const confirmed = shallowRef<PullSummary[]>([]);
  const complete = ref(false);
  const preview = shallowRef<PullSummary[]>([]);
  const items = computed(() =>
    preview.value.length
      ? [...confirmed.value, ...preview.value]
      : confirmed.value,
  );
  const previewIds = computed(
    () => new Set(preview.value.map((pr) => pr.number)),
  );
  const isPreview = (number: number) => previewIds.value.has(number);
  function applyFeedback(
    original: PullSummary,
    feedback: PullFeedback & PullVersions,
  ) {
    const rows = isPreview(original.number) ? preview : confirmed;
    if (!rows.value.includes(original)) return;
    comments?.observe(original.number, feedback);
    rows.value = rows.value.map((pr) =>
      pr === original
        ? {
            ...pr,
            ...(feedback.version === pr.version &&
              feedback.descriptionVersion && {
                descriptionVersion: feedback.descriptionVersion,
              }),
            authoredByMe: feedback.authoredByMe,
            approvedByMe: feedback.approvedByMe,
            approvalCount: feedback.approvalCount,
            minimumApprovals: feedback.minimumApprovals,
            hasComments: feedback.hasComments,
            commentCount: feedback.commentCount,
          }
        : pr,
    );
  }
  const filtering = createQueueFilters(items, filters, reviewState, isPreview);
  const badges = shallowRef(new Map<number, Change>());
  const commentRefresh = ref(0);
  const busy = ref<"all" | "poll" | number>();
  const notice = ref<{ text: string; number?: number }>();
  const error = ref<{ message: string; reconnect: boolean; number?: number }>();
  let disposed = false;
  let initialized = false;
  const lifetime = new AbortController();
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function dismissNotice() {
    clearTimeout(noticeTimer);
    noticeTimer = undefined;
    notice.value = undefined;
  }

  function checkRetryDeadline() {
    const remaining = cooldown.retryAt - Date.now();
    if (remaining > 0)
      throw new RepositoryRateLimitError(
        "The provider paused the list refresh.",
        remaining,
      );
  }

  async function refresh(number?: number, poll?: AbortSignal) {
    if (
      disposed ||
      poll?.aborted ||
      busy.value !== undefined ||
      Date.now() < cooldown.retryAt
    )
      return;
    busy.value = poll ? "poll" : (number ?? "all");
    if (number === undefined) complete.value = false;
    dismissNotice();
    error.value = undefined;
    const signal = poll
      ? AbortSignal.any([lifetime.signal, poll])
      : lifetime.signal;
    const branches =
      number === undefined ? branchUpdates?.refreshHeads(signal) : undefined;
    const next = new Map<number, PullSummary>();
    try {
      const before = new Map(items.value.map((pr) => [pr.number, pr]));
      const initialLoad = !initialized && !before.size && !poll;
      const previouslyOpen = selected?.()?.number;
      if (number === undefined) {
        for (let page = 1; ; page++) {
          checkRetryDeadline();
          const data = await api.listPullRequests(
            url,
            validatePage(page),
            model,
            length,
            signal,
            initialLoad
              ? (page) => {
                  if (signal.aborted) return;
                  // Keep a moving PR's already enriched row until this page is complete.
                  const rows = new Map<number, PullSummary>();
                  for (const pr of page.items)
                    if (!next.has(pr.number)) rows.set(pr.number, pr);
                  preview.value = [...rows.values()];
                }
              : undefined,
          );
          if (disposed || poll?.aborted) return;
          const size = next.size;
          for (const pr of data.items) next.set(pr.number, pr);
          if (data.retryAfterMs !== undefined)
            throw new RepositoryRateLimitError(
              "The provider paused the list refresh.",
              data.retryAfterMs,
            );
          if (initialLoad && data.more) {
            preview.value = [];
            confirmed.value = [...next.values()];
          }
          if (!data.more) break;
          if (size === next.size)
            throw new Error(
              `The repository service returned the same page twice. The ${terms.noun} list couldn’t be refreshed.`,
            );
        }
      } else {
        const current = await api.getOpenPull(url, number, model, length);
        // Other rows may have received newer detail feedback during this read.
        for (const pr of items.value) next.set(pr.number, pr);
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
          checkRetryDeadline();
          checked.add(id);
          const current = await api.getOpenPull(url, id, model, length);
          if (disposed || poll?.aborted) return;
          if (current) next.set(id, current);
          else next.delete(id);
          open = selected?.();
        }
      }
      // The pane can outlive the queue when review settings change.
      if (
        open &&
        !before.has(open.number) &&
        (!initialLoad ||
          previouslyOpen === open.number ||
          !next.has(open.number))
      )
        before.set(open.number, open);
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
              labels.set(id, `New ${terms.short}`);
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
              (old.commentCount !== undefined &&
                pr.commentCount !== undefined &&
                old.commentCount !== pr.commentCount) ||
              old.minimumApprovals !== pr.minimumApprovals ||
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
      preview.value = [];
      confirmed.value = [...next.values()];
      comments?.refresh(next);
      // An explicit refresh can replace or edit comments without changing the total.
      if (
        !poll &&
        !initialLoad &&
        open &&
        (number === undefined || number === open.number)
      )
        commentRefresh.value++;
      if (number === undefined) {
        initialized = true;
        complete.value = true;
      }
    } catch (cause) {
      if (!disposed && !poll?.aborted) {
        if (cause instanceof RepositoryRateLimitError) {
          cooldown.retryAt = Math.max(cooldown.retryAt, cause.retryAt);
          // Keep the last confirmed state for reconciliation on the next full
          // refresh. Missing rows on unread pages are not closed requests.
          const known = new Map(confirmed.value.map((pr) => [pr.number, pr]));
          for (const [id, pr] of next) if (!known.has(id)) known.set(id, pr);
          confirmed.value = [...known.values()];
        }
        error.value = {
          message:
            cause instanceof RepositoryRateLimitError
              ? `The provider paused the refresh. The list may be incomplete. Retry after ${new Date(cooldown.retryAt).toLocaleTimeString()}.`
              : cause instanceof Error
                ? cause.message
                : `Could not refresh ${terms.noun}s.`,
          reconnect: cause instanceof RepositoryAccessError,
          number,
        };
      }
    } finally {
      preview.value = [];
      if (branches) await branches;
      if (!disposed) busy.value = undefined;
    }
  }
  return {
    items,
    canCreatePull(branch: string) {
      return (
        complete.value &&
        !confirmed.value.some((pr) => !pr.fromFork && pr.source === branch)
      );
    },
    ...filtering,
    applyFeedback,
    commentRefresh,
    badges,
    busy,
    enriching: computed(() => !!preview.value.length),
    isPreview,
    notice,
    error,
    refresh,
    dismissNotice,
    dispose: () => {
      disposed = true;
      lifetime.abort();
      preview.value = [];
      dismissNotice();
    },
  };
}
