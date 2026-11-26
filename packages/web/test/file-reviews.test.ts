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
  expect(reviews.completed.get("first")?.report).toEqual(report);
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

it("reviews five collapsed files concurrently and cancels the whole pass before starting another", async () => {
  const client = api();
  let finish!: (value: PullReport) => void;
  const pending = new Promise<PullReport>((resolve) => {
    finish = resolve;
  });
  client.summarisePull.mockImplementation(() => pending);
  const reviewed = vi.fn();
  const reviews = createFileReviews(client, "repo", 1, [], reviewed);
  const pass = new AbortController();
  const scan = reviews.scan(
    ["a", "b", "c", "d", "e", "f"],
    pass.signal,
    () => undefined,
  );
  try {
    await vi.waitFor(() =>
      expect(client.summarisePull).toHaveBeenCalledTimes(5),
    );
    expect(reviews.states.has("f")).toBe(false);
    pass.abort();
    expect(
      client.summarisePull.mock.calls.every((call) => call[2].aborted),
    ).toBe(true);
  } finally {
    finish(report);
    await scan;
  }
  expect(client.summarisePull).toHaveBeenCalledTimes(5);
  expect(reviewed).not.toHaveBeenCalled();
});

it("tracks file activity for the tab and PR until the last running review settles", async () => {
  const client = api();
  let finish!: () => void;
  client.summarisePull.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(report);
      }),
  );
  const reviews = createFileReviews(client, "repo", 1, [], vi.fn());
  const pending = reviews.review("first");
  expect(reviews.activity.value).toBe("queued");
  await vi.waitFor(() => expect(reviews.activity.value).toBe("running"));
  const failed = reviews.review("broken");
  expect(reviews.activity.value).toBe("running");
  await failed;
  expect(reviews.activity.value).toBe("running");
  finish();
  await pending;
  expect(reviews.activity.value).toBeUndefined();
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
  expect(reviews.completed.get("first")?.report).toEqual(report);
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

it("refreshes only the requested file and keeps its previous review until a replacement succeeds", async () => {
  const client = api();
  const cached = ["first", "second"].map((path) => ({
    path,
    fingerprint: path,
    report,
  }));
  const reviews = createFileReviews(
    client,
    "repo",
    1,
    cached,
    vi.fn(),
    "chosen-model",
    "long",
  );
  const displayed = await reviews.preview("first");
  client.summarisePull.mockRejectedValueOnce(new Error("Model unavailable"));
  await reviews.review("first", displayed);
  expect(reviews.states.get("first")).toEqual({
    kind: "error",
    message: "Model unavailable",
  });
  expect(reviews.completed.get("first")).toEqual(cached[0]);

  const updated = { ...report, level: "risky" } as const;
  client.summarisePull.mockResolvedValueOnce(updated);
  await reviews.review("first", displayed);
  expect(client.getFileChange).toHaveBeenCalledOnce();
  expect(
    client.summarisePull.mock.calls.map((call) => [call[3], call[4], call[5]]),
  ).toEqual(
    Array(2).fill([
      { path: "first", fingerprint: "first" },
      "chosen-model",
      "long",
    ]),
  );
  expect(reviews.states.has("first")).toBe(false);
  expect(reviews.completed.get("first")?.report).toEqual(updated);
  expect(reviews.completed.get("second")).toEqual(cached[1]);
});
