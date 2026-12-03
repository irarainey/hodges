import type { PullFeedback, PullSummary } from "@workspace/core/repositories";
import { shallowReactive } from "vue";

export function createCommentUpdates(openPull: () => number | undefined) {
  const counts = new Map<number, number>();
  const recent = shallowReactive(
    new Map<number, ReturnType<typeof setTimeout>>(),
  );
  const unread = shallowReactive(new Set<number>());

  function forget(number: number) {
    counts.delete(number);
    clearTimeout(recent.get(number));
    recent.delete(number);
    unread.delete(number);
  }

  function observe(number: number, feedback: PullFeedback) {
    if (feedback.authoredByMe === false) return forget(number);
    if (!feedback.authoredByMe) return;
    const count = feedback.commentCount;
    if (count === undefined) return;
    const previous = counts.get(number);
    counts.set(number, count);
    if (previous === undefined || count <= previous) return;
    if (openPull() !== number) unread.add(number);
    clearTimeout(recent.get(number));
    recent.set(
      number,
      setTimeout(() => recent.delete(number), 10_000),
    );
  }

  function refresh(items: Map<number, PullSummary>) {
    for (const number of counts.keys()) if (!items.has(number)) forget(number);
    for (const pr of items.values()) observe(pr.number, pr);
  }
  function clear() {
    for (const number of counts.keys()) forget(number);
  }
  return { recent, unread, observe, refresh, clear };
}
