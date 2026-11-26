import type { PullReport } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { queueSummary } from "../src/api/summary-queue";

it("shares three slots across reviews, skips cancelled waiters and releases a slot on failure", async () => {
  const report: PullReport = {
    level: "low",
    rationale: "A small change.",
    summary: "Text updated.",
  };
  const active = new AbortController().signal;
  const slots = Array.from({ length: 3 }, () => {
    let finish!: (value: PullReport) => void;
    let fail!: (error: Error) => void;
    const run = vi.fn(
      () =>
        new Promise<PullReport>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    );
    const result = queueSummary(active, run);
    return {
      run,
      result,
      finish: () => finish(report),
      fail: () => fail(new Error("Disconnected")),
    };
  });
  expect(slots.every((slot) => slot.run.mock.calls.length === 1)).toBe(true);
  const closed = new AbortController();
  const file = vi.fn(async () => report);
  const skipped = queueSummary(closed.signal, file);
  const last = queueSummary(active, file);
  closed.abort();
  await expect(skipped).rejects.toMatchObject({ name: "AbortError" });
  expect(file).not.toHaveBeenCalled();
  slots[1].fail();
  await expect(slots[1].result).rejects.toThrow("Disconnected");
  await expect(last).resolves.toEqual(report);
  expect(file).toHaveBeenCalledOnce();
  slots[0].finish();
  slots[2].finish();
  await Promise.all([slots[0].result, slots[2].result]);
});
