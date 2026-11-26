import type { PullReport } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { queueSummary } from "../src/api/summary-queue";

it("only runs the next visible file after the PR finishes, even if the PR fails", async () => {
  const report: PullReport = {
    level: "low",
    rationale: "A small change.",
    summary: "Text updated.",
  };
  let fail!: (cause: Error) => void;
  const pr = new Promise<PullReport>((_, reject) => {
    fail = reject;
  });
  const file = vi.fn(async () => report);
  const closed = new AbortController();
  const active = new AbortController().signal;
  const first = queueSummary(active, () => pr);
  const skipped = queueSummary(closed.signal, file);
  const last = queueSummary(active, file);
  closed.abort();
  await Promise.resolve();
  expect(file).not.toHaveBeenCalled();
  fail(new Error("Disconnected"));
  await expect(first).rejects.toThrow("Disconnected");
  await expect(skipped).rejects.toMatchObject({ name: "AbortError" });
  await expect(last).resolves.toEqual(report);
  expect(file).toHaveBeenCalledOnce();
});
