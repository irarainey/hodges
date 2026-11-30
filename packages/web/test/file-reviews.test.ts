import {
  type ApiClient,
  type CachedFileReport,
  defaultReviewConcurrency,
  type FileReport,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { createFilePreviews } from "../src/review/file-previews";
import {
  adjacentFileReviews,
  createFileReviews,
  groupChangedFiles,
  nearbyPreviews,
  summariseFileReviews,
} from "../src/review/file-reviews";

const report: FileReport = {
  level: "low",
  scores: fixtureScores(1),
  findings: [],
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

it("counts files and diff notes separately using only current reviews for the selected PR's eligible files", () => {
  const note = {
    area: "correctness",
    kind: "incorrect",
    side: "after",
    startLine: 1,
    endLine: 1,
    comment: "Returns a stale result.",
  } as const;
  const risky: FileReport = {
    ...report,
    level: "risky",
    scores: fixtureScores(3),
    findings: [note, { ...note, startLine: 3, endLine: 3 }],
  };
  const cached = new Map<string, CachedFileReport>();
  for (const [path, saved] of [
    ["a.ts", risky],
    ["b.ts", report],
    ["old.ts", { ...risky, previous: true }],
    ["removed.ts", risky],
    ["rows.csv", risky],
  ] as const)
    cached.set(path, { path, fingerprint: path, report: saved });
  const files = ["a.ts", "b.ts", "old.ts", "pending.ts", "rows.csv"].map(
    (path) => ({ path, status: "modified" }),
  );
  const summary = summariseFileReviews(files, cached);
  expect(summary).toMatchObject({
    eligible: 4,
    reviewed: 2,
    risk: { risky: 1, low: 1 },
    notes: 2,
  });
  expect([...summary.byKind]).toEqual([["incorrect", 2]]);
  cached.delete("a.ts");
  expect(summariseFileReviews(files, cached).highest).toBe("low");
  cached.delete("b.ts");
  expect(summariseFileReviews(files, cached).highest).toBeUndefined();
  expect(summariseFileReviews(files)).toMatchObject({
    eligible: 4,
    reviewed: 0,
    notes: 0,
  });
});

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

it("groups by review profile in reading order without losing files or showing empty groups", () => {
  const files = [
    ".dockerignore",
    "settings.yml",
    "feature.ts",
    "README.md",
    "requirements-dev.txt",
    "Main.vue",
    "assets/ICON.SvG",
    "data/values.parquet",
    "print/guide.PDF",
  ].map((path) => ({ path, status: "modified" }));
  expect(groupChangedFiles(files)).toEqual([
    { label: "Code", files: [files[2], files[5]] },
    { label: "Configuration", files: [files[0], files[1], files[4]] },
    { label: "Documentation", files: [files[3]] },
    { label: "Images", files: [files[6]] },
    { label: "Data", files: [files[7]] },
    { label: "PDFs", files: [files[8]] },
  ]);
  expect(groupChangedFiles([files[0]])).toEqual([
    { label: "Configuration", files: [files[0]] },
  ]);
});

it("navigates in displayed order, skipping missing and excluded reviews without wrapping", () => {
  const rows = ["z.ts", "queue.ts", "a.ts", "logo.svg", "guide.md"].map(
    (path) => ({
      file: { path, status: "modified" },
      report: path === "queue.ts" ? undefined : report,
    }),
  );
  const first = { path: "z.ts", index: 0 };
  const middle = { path: "a.ts", index: 2 };
  const last = { path: "guide.md", index: 4 };
  expect(adjacentFileReviews(rows, first.path)).toEqual({ next: middle });
  expect(adjacentFileReviews(rows, middle.path)).toEqual({
    previous: first,
    next: last,
  });
  expect(adjacentFileReviews(rows, last.path)).toEqual({ previous: middle });
  expect(adjacentFileReviews(rows.slice(0, 2), first.path)).toEqual({});
  expect(nearbyPreviews(rows)).toEqual([first.path, middle.path, last.path]);
  expect(nearbyPreviews(rows, middle.path)).toEqual([last.path, first.path]);
  expect(nearbyPreviews(rows.map((row) => ({ file: row.file })))).toEqual([
    "z.ts",
    "queue.ts",
    "a.ts",
  ]);
});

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

it("does not cache a different revision or publish a late diff after leaving the PR", async () => {
  const { lifetime, change, load, previews } = preloadFixture();
  load.mockResolvedValueOnce(change("a", "new-head"));
  previews.preload(["a", "b"]);
  await expect(previews.preview("a")).rejects.toThrow("PR changed");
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

it("ranks new and cached reviews worst first without shuffling ties or unscored files", async () => {
  const client = api();
  client.summarisePull.mockResolvedValue({
    ...report,
    level: "dangerous",
    scores: fixtureScores(4),
  });
  const files = ["pending", "first", "unrated", "new", "second", "ok"].map(
    (path) => ({ path, status: "modified" }),
  );
  const cached = [
    { path: "second", report },
    { path: "first", report },
    {
      path: "ok",
      report: { ...report, level: "ok", scores: fixtureScores(0) },
    },
    {
      path: "unrated",
      report: { ...report, level: "unrated", scores: fixtureScores(null) },
    },
  ] as const;
  const reviews = createFileReviews(
    client,
    "repo",
    1,
    cached.map((file) => ({ ...file, fingerprint: file.path })),
    vi.fn(),
  );
  const order = () => reviews.rankFiles(files).map(({ file }) => file.path);
  expect(order()).toEqual([
    "first",
    "second",
    "ok",
    "pending",
    "unrated",
    "new",
  ]);
  const previous = reviews.rankFiles(files);
  await reviews.review("new");
  expect(
    reviews.rankFiles(files, "second", previous).map(({ file }) => file.path),
  ).toEqual(["new", "second", "first", "ok", "pending", "unrated"]);
  expect(order()).toEqual([
    "new",
    "first",
    "second",
    "ok",
    "pending",
    "unrated",
  ]);
  reviews.markPrevious("first");
  expect(reviews.completed.get("first")?.report.previous).toBe(true);
  expect(order()[1]).toBe("first");
});

it("keeps cached ratings and findings until a file refresh succeeds", async () => {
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
  const cached = ["first", "second"].map((path) => ({
    path,
    fingerprint: path,
    report: annotated,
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
