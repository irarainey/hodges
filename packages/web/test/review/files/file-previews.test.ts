import type { FileChange } from "@workspace/core/file-change";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { expect, it, vi } from "vitest";
import { createFilePreviews } from "../../../src/review/files/file-previews";

function preloadFixture() {
  const lifetime = new AbortController();
  const change = (path: string, revision = "head"): FileChange => ({
    path,
    revision,
    status: "added",
    kind: "patch",
    patch: `+${path}`,
    partial: false,
    fingerprint: path,
  });
  const load = vi.fn(async (path: string, _signal: AbortSignal) =>
    change(path),
  );
  const previews = createFilePreviews(load, lifetime.signal, "head");
  return { lifetime, change, load, previews };
}

it("warms only three diffs serially and shares the current download with a click", async () => {
  const { change, load, previews } = preloadFixture();
  let finish!: () => void;
  load.mockImplementationOnce(
    (path) =>
      new Promise((resolve) => {
        finish = () => resolve(change(path));
      }),
  );
  previews.preload(["a", "b", "c", "d"]);
  await Promise.resolve();
  const click = previews.preview("a");
  expect(load.mock.calls.map(([path]) => path)).toEqual(["a"]);
  finish();
  expect(await click).toEqual(change("a"));
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(await previews.preview("c")).toEqual(change("c"));
  expect(load.mock.calls.map(([path]) => path)).toEqual(["a", "b", "c"]);
});

it("interrupts speculative reads for a click and replaces the old read-ahead window", async () => {
  const { load, previews } = preloadFixture();
  load.mockImplementationOnce(
    (_, signal) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  previews.preload(["slow", "old"]);
  await Promise.resolve();
  const click = previews.preview("clicked");
  previews.preload(["neighbour"]);
  await click;
  expect(load.mock.calls[0][1].aborted).toBe(true);
  await vi.waitFor(() =>
    expect(load.mock.calls.map(([path]) => path)).toEqual([
      "slow",
      "clicked",
      "neighbour",
    ]),
  );
});

it("clears speculation on leaving Files but lets a read promoted by a click finish", async () => {
  const { change, load, previews } = preloadFixture();
  load.mockImplementationOnce(
    (_, signal) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  previews.preload(["first", "unused"]);
  await Promise.resolve();
  previews.preload([]);
  expect(load.mock.calls[0][1].aborted).toBe(true);
  const clicked = previews.preview("first");
  previews.preload(["first", "unused"]);
  previews.preload([]);
  expect(await clicked).toEqual(change("first"));
  expect(load.mock.calls.map(([path]) => path)).toEqual(["first", "first"]);
});

it("does not cache a different revision or publish a late diff after leaving the PR", async () => {
  const { lifetime, change, load, previews } = preloadFixture();
  load.mockResolvedValueOnce(change("a", "new-head"));
  previews.preload(["a", "b"]);
  await expect(previews.preview("a")).rejects.toThrow(StaleFileDiffError);
  expect(await previews.preview("a")).toEqual(change("a"));
  let finish!: () => void;
  load.mockImplementationOnce(
    (path) =>
      new Promise((resolve) => {
        finish = () => resolve(change(path));
      }),
  );
  previews.preload(["before-close", "after-close"]);
  await vi.waitFor(() => expect(finish).toBeDefined());
  const click = previews.preview("before-close");
  lifetime.abort();
  finish();
  await expect(click).rejects.toMatchObject({ name: "AbortError" });
  await expect(previews.preview("a")).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(load.mock.calls.map(([path]) => path)).toEqual([
    "a",
    "a",
    "before-close",
  ]);
});
