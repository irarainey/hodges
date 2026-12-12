import { setImmediate } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { reviewConcurrency } from "../../../src/contracts/review-options";
import { chunkStage } from "../../../src/review/files/chunk-stage";
import { SessionReviewSlots } from "../../../src/review/scheduler";

const signal = new AbortController().signal;
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

it("serves queued calls first, then starts another block when a different session releases spare capacity", async () => {
  const other = new SessionReviewSlots();
  other.setLimit(reviewConcurrency);
  const holds = Array.from({ length: reviewConcurrency - 1 }, gate);
  const occupied = holds.map(({ wait }) => other.run(signal, () => wait));
  const slots = new SessionReviewSlots();
  const holdBlocks = gate();
  const started = vi.fn(() => holdBlocks.wait);
  const stage = chunkStage(3, slots, signal, () => slots.run(signal, started));
  const holdPeer = gate();
  const peer = vi.fn(() => holdPeer.wait);
  const queued = other.run(signal, peer);
  try {
    await setImmediate();
    expect(started).toHaveBeenCalledTimes(1);
    expect(peer).not.toHaveBeenCalled();

    holds[0].release();
    holds[1].release();
    await Promise.all(occupied.slice(0, 2));
    await setImmediate();
    expect(peer).toHaveBeenCalledOnce();
    expect(slots.available).toBe(1);
    expect(started).toHaveBeenCalledTimes(1);

    holds[2].release();
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(2));
    expect(slots.available).toBe(1);
  } finally {
    for (const hold of holds) hold.release();
    holdPeer.release();
    holdBlocks.release();
    await Promise.all([...occupied, queued, stage]);
  }
});

it("caps an idle file at four blocks and returns source order when later blocks finish first", async () => {
  const slots = new SessionReviewSlots();
  const blocks = Array.from({ length: 6 }, gate);
  const started: number[] = [];
  const stage = chunkStage(blocks.length, slots, signal, (i) =>
    slots.run(signal, async () => {
      started.push(i);
      await blocks[i].wait;
      return i;
    }),
  );
  try {
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3]));
    blocks[3].release();
    blocks[1].release();
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3, 4, 5]));
  } finally {
    for (const block of blocks) block.release();
    await stage;
  }
  expect(await stage).toEqual([0, 1, 2, 3, 4, 5]);
});

it("waits for a whole extra model panel plus headroom, including when the preference rises mid-block", async () => {
  const slots = new SessionReviewSlots();
  slots.setLimit(4);
  const hold = gate();
  const call = vi.fn(() => hold.wait);
  const stage = chunkStage(
    3,
    slots,
    signal,
    () => Promise.all([slots.run(signal, call), slots.run(signal, call)]),
    2,
  );
  try {
    await setImmediate();
    expect(call).toHaveBeenCalledTimes(2);
    slots.setLimit(5);
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(4));
    expect(slots.available).toBe(1);
  } finally {
    hold.release();
    await stage;
  }
});
