import type { ApiClient, PullReport } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { expect, it, vi } from "vitest";
import { createFileReviews } from "../src/review/file-reviews";

const report: PullReport = {
  level: "low",
  rationale: "Text only.",
  summary: "Updated text.",
};
function api() {
  return {
    getFileChange: vi.fn<ApiClient["getFileChange"]>(
      async (_, __, path): Promise<FileChange> => {
        const file = { path, status: "modified" };
        if (path === "broken") throw new Error("Access denied");
        return path === "binary"
          ? { ...file, kind: "unavailable", reason: "Binary" }
          : {
              ...file,
              kind: "patch",
              partial: false,
              patch: "sample",
              fingerprint: path,
            };
      },
    ),
    summarisePull: vi.fn<ApiClient["summarisePull"]>(async () => report),
  };
}

it("rates collapsed files, skips unavailable diffs and continues after a file fails", async () => {
  const client = api();
  const reviews = createFileReviews(client, "repo", 1, [], vi.fn());
  await reviews.scan(
    ["first", "binary", "broken", "second"],
    new AbortController().signal,
    () => undefined,
  );
  expect(client.summarisePull.mock.calls.map((call) => call[3]?.path)).toEqual([
    "first",
    "second",
  ]);
  expect(reviews.states.get("first")).toMatchObject({ kind: "done", report });
  expect(reviews.states.get("binary")?.kind).toBe("unavailable");
  expect(reviews.states.get("broken")?.kind).toBe("error");
  await reviews.preview("second");
  expect(client.getFileChange).toHaveBeenCalledTimes(4);
});

it("shares an in-flight preview and does not publish or start further work after leaving the PR", async () => {
  const client = api();
  let resolve!: (change: FileChange) => void;
  client.getFileChange.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const reviewed = vi.fn();
  const reviews = createFileReviews(client, "repo", 1, [], reviewed);
  const scan = reviews.scan(
    ["a", "b"],
    new AbortController().signal,
    () => undefined,
  );
  const openFile = reviews.preview("a");
  await Promise.resolve();
  reviews.dispose();
  resolve({
    kind: "patch",
    status: "modified",
    partial: false,
    fingerprint: "a",
    patch: "a",
    path: "a",
  });

  await expect(openFile).rejects.toMatchObject({ name: "AbortError" });
  await scan;
  expect(client.getFileChange).toHaveBeenCalledOnce();
  expect(client.summarisePull).not.toHaveBeenCalled();
  expect(reviewed).not.toHaveBeenCalled();
});

it("reviews three collapsed files concurrently and cancels the whole pass before starting another", async () => {
  const client = api();
  let finish!: (value: PullReport) => void;
  const pending = new Promise<PullReport>((resolve) => {
    finish = resolve;
  });
  client.summarisePull.mockImplementation(() => pending);
  const reviewed = vi.fn();
  const reviews = createFileReviews(client, "repo", 1, [], reviewed);
  const pass = new AbortController();
  const scan = reviews.scan(["a", "b", "c", "d"], pass.signal, () => undefined);
  try {
    await vi.waitFor(() =>
      expect(client.summarisePull).toHaveBeenCalledTimes(3),
    );
    expect(reviews.states.has("d")).toBe(false);
    pass.abort();
    expect(
      client.summarisePull.mock.calls.every((call) => call[2].aborted),
    ).toBe(true);
  } finally {
    finish(report);
    await scan;
  }
  expect(client.summarisePull).toHaveBeenCalledTimes(3);
  expect(reviewed).not.toHaveBeenCalled();
});

it("restores cached ratings even in manual mode and only queues missing files", async () => {
  const client = api();
  const reviews = createFileReviews(
    client,
    "repo",
    1,
    [{ path: "first", fingerprint: "first", report }],
    vi.fn(),
  );
  expect(reviews.states.get("first")).toMatchObject({ kind: "done", report });
  expect(client.getFileChange).not.toHaveBeenCalled();
  await reviews.scan(
    ["first", "second"],
    new AbortController().signal,
    () => undefined,
  );
  expect(client.getFileChange.mock.calls.map((call) => call[2])).toEqual([
    "second",
  ]);
  expect(client.summarisePull.mock.calls.map((call) => call[3]?.path)).toEqual([
    "second",
  ]);
});
