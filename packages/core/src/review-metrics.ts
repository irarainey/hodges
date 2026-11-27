import { AsyncLocalStorage } from "node:async_hooks";

const active = new AsyncLocalStorage<{
  start: number;
  counts: Record<string, number>;
}>();

export function recordReviewMetric(name: string, value = 1) {
  const data = active.getStore();
  if (data) data.counts[name] = (data.counts[name] ?? 0) + value;
}

export function firstFileReady() {
  const data = active.getStore();
  if (data && data.counts.firstFileMs === undefined)
    data.counts.firstFileMs = Math.round(performance.now() - data.start);
}

export function measureReview<T>(
  run: () => Promise<T>,
  report?: (counts: Readonly<Record<string, number>>) => void,
) {
  const counts: Record<string, number> = {};
  const start = performance.now();
  return active.run({ start, counts }, async () => {
    try {
      const result = await run();
      counts.completed = 1;
      return result;
    } finally {
      counts.totalMs = Math.round(performance.now() - start);
      if (report) report(counts);
      else if (process.env.HODGES_REVIEW_METRICS === "1")
        console.info("review metrics", JSON.stringify(counts));
    }
  });
}
