import { setImmediate } from "node:timers/promises";
import { reviewConcurrency } from "@workspace/core/contracts";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";
import { expect, it, vi } from "vitest";
import { channels } from "../src/channels";
import {
  type RegisterRepositoryHandler,
  registerRepositoryHandlers,
} from "../src/repository-handlers";

it("waits for a host model slot before the desktop handler lists GitHub models", async () => {
  const credentials = { mode: "github", token: "test-only" } as const;
  const models = [{ id: "example", name: "Example" }];
  const read = vi.fn(async () => credentials);
  const listReviewModels = vi.fn(async () => models);
  const handlers = new Map<string, Parameters<RegisterRepositoryHandler>[2]>();
  registerRepositoryHandlers(
    (channel, _, handle) => handlers.set(channel, handle),
    {
      read,
      profile: vi.fn(),
      saveRepository: vi.fn(),
      removeRepository: vi.fn(),
    },
    { listReviewModels, summarisePull: vi.fn(), summariseFile: vi.fn() },
    { activeReviews: new Map() },
  );
  const listing = handlers.get(channels.listReviewModels);
  expect.assert(listing);

  const slots = new SessionReviewSlots();
  slots.setLimit(reviewConcurrency);
  const signal = new AbortController().signal;
  const releases: (() => void)[] = [];
  const started = vi.fn();
  const jobs = Array.from({ length: reviewConcurrency }, () => {
    const gate = new Promise<void>((resolve) => releases.push(resolve));
    return slots.run(signal, () => {
      started();
      return gate;
    });
  });
  try {
    await setImmediate();
    expect(started).toHaveBeenCalledTimes(reviewConcurrency);
    const result = listing(undefined, vi.fn());
    await setImmediate();
    expect(read).toHaveBeenCalledOnce();
    expect(listReviewModels).not.toHaveBeenCalled();

    releases[0]();
    await expect(result).resolves.toEqual(models);
    expect(listReviewModels).toHaveBeenCalledExactlyOnceWith(
      credentials,
      expect.any(AbortSignal),
    );
  } finally {
    for (const release of releases) release();
    await Promise.all(jobs);
  }
});
