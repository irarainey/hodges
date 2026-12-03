import {
  type CachedFileReport,
  defaultReviewConcurrency,
  type FileReport,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { expect, it, vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { createFileReviews } from "../../../src/review/files/file-reviews";
import { api, report } from "./fixture";

it("reviews requested files but does not send unavailable or unreadable diffs to the model", async () => {
  const client = api();
  const reviews = createFileReviews(client, "repo", 1, [], vi.fn());
  for (const path of [
    "first",
    "binary",
    "broken",
    "map.SVG",
    "rows.csv",
    "guide.PDF",
    "second",
  ])
    await reviews.review(path);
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
  const scan = reviews.review("a");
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

it("cancels pending standalone file requests when the open PR is disposed", async () => {
  const client = api();
  let finish!: (value: FileReport) => void;
  const pending = new Promise<FileReport>((resolve) => {
    finish = resolve;
  });
  client.summarisePull.mockImplementation(() => pending);
  const reviewed = vi.fn();
  const reviews = createFileReviews(client, "repo", 1, [], reviewed);
  const scan = Promise.all(
    Array.from({ length: defaultReviewConcurrency + 1 }, (_, i) =>
      reviews.review(`file-${i}`),
    ),
  );
  try {
    await vi.waitFor(() =>
      expect(client.summarisePull).toHaveBeenCalledTimes(
        defaultReviewConcurrency,
      ),
    );
    reviews.dispose();
    expect(
      client.summarisePull.mock.calls.every((call) => call[2].aborted),
    ).toBe(true);
  } finally {
    finish(report);
    await scan;
  }
  expect(client.summarisePull).toHaveBeenCalledTimes(defaultReviewConcurrency);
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
  expect(reviews.activity.value).toEqual({
    phase: "queued",
    label: "1 file queued",
  });
  await vi.waitFor(() => expect(reviews.activity.value?.phase).toBe("running"));
  const failed = reviews.review("broken");
  expect(reviews.activity.value).toEqual({
    phase: "running",
    label: "2 files left",
  });
  await failed;
  expect(reviews.activity.value).toEqual({
    phase: "running",
    label: "1 file left",
  });
  finish();
  await pending;
  expect(reviews.activity.value).toBeUndefined();
});

it("restores cached ratings without starting any requests", () => {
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
  expect(client.summarisePull).not.toHaveBeenCalled();
});

it("restores the saved result immediately when cancelled before the diff is ready", async () => {
  const client = api();
  const cached = { path: "first", fingerprint: "first", report };
  const reviews = createFileReviews(client, "repo", 1, [cached], vi.fn());
  const pending = reviews.review(cached.path);
  expect(reviews.states.get(cached.path)?.kind).toBe("queued");
  expect(reviews.visibleFile(cached.path)).toBeUndefined();
  reviews.cancel(cached.path);
  expect(reviews.visibleFile(cached.path)).toEqual(cached);
  await pending;
  expect(client.summarisePull).not.toHaveBeenCalled();
});

it("keeps a restarted row ranked without displaying its old report and cancels only that file", async () => {
  const client = api();
  const files = ["other.ts", "priority.ts"].map((path) => ({
    path,
    status: "modified",
  }));
  const cached = {
    path: "priority.ts",
    fingerprint: "priority.ts",
    report,
  };
  const reviews = createFileReviews(client, "repo", 1, [cached], vi.fn());
  let finish!: (value: FileReport) => void;
  client.summarisePull.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const priority = reviews.review(cached.path);
  const other = reviews.review("other.ts");
  try {
    const [first] = reviews.rankFiles(files);
    expect(first.file.path).toBe(cached.path);
    expect(first.report).toBeUndefined();
    await vi.waitFor(() =>
      expect(client.summarisePull).toHaveBeenCalledTimes(2),
    );
    reviews.cancel(cached.path);
    expect(
      client.summarisePull.mock.calls.map((call) => [
        call[3]?.path,
        call[2].aborted,
      ]),
    ).toEqual([
      [cached.path, true],
      ["other.ts", false],
    ]);
    expect(reviews.states.has(cached.path)).toBe(false);
    expect(reviews.rankFiles(files)[0].report).toEqual(cached.report);
  } finally {
    finish(report);
    await Promise.all([priority, other]);
  }
  expect(reviews.visibleFile(cached.path)).toEqual(cached);
  expect(reviews.completed.get("other.ts")?.report).toEqual(report);
});

it("marks only the discussed file review, including after reuse or replacement", () => {
  const first = {
    path: "one.ts",
    fingerprint: "one",
    report: { ...report, chatId: "chat-one" },
  };
  const second = {
    path: "two.ts",
    fingerprint: "two",
    report: { ...report, chatId: "chat-two" },
  };
  const reviews = createFileReviews(
    api(),
    "repo",
    1,
    [first, { ...second, discussed: true }],
    vi.fn(),
  );
  expect(reviews.discussionId(first.path)).toBeUndefined();
  expect(reviews.discussionId(second.path)).toBe(second.report.chatId);
  reviews.noteDiscussion(first.report.chatId);
  expect(reviews.discussionId(first.path)).toBe(first.report.chatId);
  reviews.completed.set(first.path, {
    ...first,
    report: { ...report, chatId: "new-review" },
  });
  expect(reviews.discussionId(first.path)).toBeUndefined();
  reviews.completed.set(first.path, first);
  expect(reviews.discussionId(first.path)).toBe(first.report.chatId);
  reviews.markPrevious(first.path);
  expect(reviews.discussionId(first.path)).toBeUndefined();
});

it("hides a saved file review while retrying, restores it on failure and replaces it on success", async () => {
  const client = api();
  const annotated: FileReport = {
    ...report,
    scores: fixtureScores(3),
    level: "risky",
    findings: [
      {
        area: "correctness",
        kind: "incorrect",
        side: "after",
        startLine: 1,
        endLine: 1,
        comment: "The returned value is ignored.",
      },
    ],
  };
  const cached = ["first", "second"].map<CachedFileReport>((path) => ({
    path,
    fingerprint: path,
    report: { ...annotated, chatId: `discussion-${path}` },
    discussed: true,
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
  const refreshing = reviews.review("first", displayed);
  expect(reviews.states.get("first")?.kind).toBe("running");
  expect(reviews.visibleFile("first")).toBeUndefined();
  expect(reviews.discussionId("first")).toBeUndefined();
  expect(reviews.completed.get("second")).toEqual(cached[1]);
  await refreshing;
  expect(reviews.states.get("first")).toEqual({
    kind: "error",
    message: "Model unavailable",
  });
  expect(reviews.visibleFile("first")).toEqual(cached[0]);
  expect(reviews.discussionId("first")).toBe(cached[0].report.chatId);

  const updated = {
    ...report,
    level: "medium",
    scores: fixtureScores(2),
  } as const;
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
