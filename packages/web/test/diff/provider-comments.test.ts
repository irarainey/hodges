import { diagnosticLine, isRendererRecord } from "@workspace/core/activity-log";
import type { ApiClient, InlineComment } from "@workspace/core/contracts";
import { sourceDiffLines } from "@workspace/core/diff-lines";
import { expect, it, onTestFinished, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { threadComments } from "../../src/diff/comment-threads";
import {
  commentsByFile,
  locateComments,
  useCommentRead,
  useProviderComments,
} from "../../src/diff/provider-comments";
import { deferred } from "../workspace/fixture";

const comment: InlineComment = {
  id: "1",
  path: "example.ts",
  side: "new",
  line: 2,
  author: "Private reviewer",
  createdAt: "2026-03-19T13:00:00Z",
  body: "Private discussion, not review evidence.",
};

it("keeps a pending discussion read when metadata arrives, but replaces it on a real change", async () => {
  const pending = deferred<string[]>();
  const read = vi.fn((_pr: number, _signal: AbortSignal) => pending.promise);
  const pull = ref(1),
    count = ref<number>(),
    version = ref<string>();
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const state = scope.run(() =>
    useCommentRead(
      () => {
        const number = pull.value;
        return (signal) => read(number, signal);
      },
      () => count.value,
      () => version.value,
    ),
  );
  expect.assert(state);
  count.value = 2;
  await nextTick();
  version.value = "v1";
  await nextTick();
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][1].aborted).toBe(false);
  version.value = "v2";
  await nextTick();
  expect(read.mock.calls[0][1].aborted).toBe(true);
  expect(read).toHaveBeenCalledTimes(2);
  count.value = 3;
  await nextTick();
  expect(read.mock.calls[1][1].aborted).toBe(true);
  pull.value = 2;
  count.value = undefined;
  version.value = undefined;
  await nextTick();
  expect(read).toHaveBeenCalledTimes(4);
  expect(read.mock.calls[2][1].aborted).toBe(true);
  pending.resolve(["current"]);
  await nextTick();
  expect(state.comments.value).toEqual(["current"]);
  count.value = 1;
  version.value = "v3";
  await nextTick();
  expect(read).toHaveBeenCalledTimes(4);
});

it("keeps replies with their parent, even across intervening posts and out-of-order delivery", () => {
  const rows = threadComments([
    { ...comment, id: "c", parentId: "b" },
    { ...comment, id: "a", author: "A" },
    { ...comment, id: "other" },
    { ...comment, id: "b", author: "B", parentId: "a" },
    { ...comment, id: "d", parentId: "a" },
    { ...comment, id: "orphan", parentId: "deleted" },
  ]);
  expect(
    rows.map(({ comment, depth, replyTo }) => [comment.id, depth, replyTo]),
  ).toEqual([
    ["a", 0, undefined],
    ["b", 1, "A"],
    ["c", 2, "B"],
    ["d", 1, "A"],
    ["other", 0, undefined],
    ["orphan", 0, undefined],
  ]);
});

it("still displays each comment once when parent links form a cycle", () => {
  const rows = threadComments([
    { ...comment, id: "a", parentId: "b" },
    { ...comment, id: "b", parentId: "a" },
  ]);
  expect(rows.map((row) => row.comment.id)).toEqual(["a", "b"]);
});

it("indexes file and line comments for collapsed rows, including old paths on renames", () => {
  const file = {
    status: "renamed",
    path: "example.ts",
    previousPath: "old.ts",
  };
  const before = { ...comment, id: "2", path: "old.ts", side: "old" as const };
  const whole = {
    id: "3",
    path: file.path,
    author: comment.author,
    createdAt: comment.createdAt,
    body: comment.body,
  };
  const indexed = commentsByFile(
    [file, { path: "empty.ts", status: "added" }],
    [comment, before, whole, { ...comment, id: "4", path: "old.ts" }],
  );
  expect([...indexed]).toEqual([[file.path, [comment, before, whole]]]);
});

it("places comments and replies on the provider's side and keeps off-screen comments separate", () => {
  const removed: InlineComment = { ...comment, id: "2", side: "old" };
  const reply = { ...comment, id: "3" };
  const context = { ...comment, id: "4", line: 1 };
  const outside = { ...comment, id: "5", line: 7 };
  const locations = locateComments(
    sourceDiffLines("@@ -1,2 +1,2 @@\n same\n-old\n+new"),
    [comment, removed, reply, context, outside],
  );
  expect([...locations.rows]).toEqual([
    [3, [comment, reply]],
    [2, [removed]],
    [1, [context]],
  ]);
  expect(locations.hunks.get(0)).toEqual([comment, removed, reply, context]);
  expect(locations.outside).toEqual([outside]);
});

it("counts unplaced Azure threads on a renamed file without moving current new-side lines", () => {
  const file = {
    path: "/now.ts",
    previousPath: "/before.ts",
    status: "rename, edit",
  };
  const unplaced = {
    id: "2",
    path: "before.ts",
    unplaced: true as const,
    body: comment.body,
    author: comment.author,
    createdAt: comment.createdAt,
  };
  const index = commentsByFile(
    [file],
    [unplaced, { ...comment, path: "before.ts" }],
    true,
  );
  expect(index.get(file.path)).toEqual([unplaced]);
});

it.each(["pending", "finished"])(
  "rechecks an empty %s read once when the first positive count arrives",
  async (phase) => {
    const first = deferred<InlineComment[]>();
    const count = ref<number>();
    const read = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue([]);
    const scope = effectScope();
    onTestFinished(() => scope.stop());
    const state = scope.run(() =>
      useCommentRead<InlineComment>(
        () => read,
        () => count.value,
      ),
    );
    expect.assert(state);
    if (phase === "finished") {
      first.resolve([]);
      await nextTick();
    }
    count.value = 3;
    await nextTick();
    if (phase === "pending") {
      expect(read).toHaveBeenCalledTimes(1);
      first.resolve([]);
    }
    await vi.waitFor(() => expect(state.loading.value).toBe(false));
    expect(read).toHaveBeenCalledTimes(2);
    count.value = undefined;
    await nextTick();
    count.value = 3;
    await nextTick();
    expect(read).toHaveBeenCalledTimes(2);
  },
);

it("matches Azure file and old-side paths after refresh and logs only validated counts", async () => {
  const records = captureActivity(webActivity);
  const refresh = ref(0);
  const path = "/private-current.ts";
  const files = [{ path, previousPath: "/private-old.ts", status: "renamed" }];
  const comments = [
    { ...comment, path: "private-current.ts" },
    { ...comment, id: "2", side: "old" as const, path: "private-old.ts" },
    { ...comment, id: "3", path: "private-old.ts" },
    { ...comment, id: "4", path: "PRIVATE-CURRENT.ts" },
  ];
  expect(commentsByFile(files, comments).size).toBe(0);
  const getInlineComments = vi
    .fn<ApiClient["getInlineComments"]>()
    .mockResolvedValueOnce([])
    .mockResolvedValue(comments);
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const state = scope.run(() =>
    useProviderComments(
      { getInlineComments },
      () =>
        "https://dev.azure.com/private-org/project/_git/tool/pullrequest/86753",
      () => JSON.stringify(["a".repeat(40), "b".repeat(40)]),
      () => 4,
      () => files,
      () => refresh.value,
    ),
  );
  expect.assert(state);
  await nextTick();
  expect(state.byFile.value.size).toBe(0);
  refresh.value++;
  await nextTick();
  await nextTick();
  expect(state.byFile.value.get(path)).toEqual(comments.slice(0, 2));
  expect(getInlineComments).toHaveBeenCalledTimes(2);
  const record = records.at(-1);
  expect.assert(record);
  expect(isRendererRecord(record)).toBe(true);
  expect(diagnosticLine(record)).toContain("returned=4 matched=2 skipped=2");
  expect(JSON.stringify(records)).not.toMatch(/private|86753|example\.ts/i);
  for (const commentCounts of [
    { returned: 2, matched: 3 },
    { returned: "private", matched: 0 },
    { returned: 2, matched: 1, path },
  ]) {
    expect(isRendererRecord({ ...record, commentCounts })).toBe(false);
  }
  expect(isRendererRecord({ ...record, action: "getPullDetails" })).toBe(false);
});

it("doesn't read disabled discussion and ignores late replies after a retarget or opt-out", async () => {
  const old = deferred<InlineComment[]>(),
    current = deferred<InlineComment[]>();
  const getInlineComments = vi
    .fn<ApiClient["getInlineComments"]>()
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise)
    .mockResolvedValue([comment]);
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const url = ref<string>(),
    revision = ref(JSON.stringify(["a".repeat(40), "b".repeat(40)])),
    count = ref(1);
  const state = scope.run(() =>
    useProviderComments(
      { getInlineComments },
      () => url.value,
      () => revision.value,
      () => count.value,
      () => [],
    ),
  );
  expect.assert(state);
  expect(getInlineComments).not.toHaveBeenCalled();
  url.value = "https://github.com/acme/private/pull/42";
  await nextTick();
  revision.value = JSON.stringify(["a".repeat(40), "c".repeat(40)]);
  await nextTick();
  expect(getInlineComments.mock.calls[0][3].aborted).toBe(true);
  old.resolve([comment]);
  await nextTick();
  expect(state.comments.value).toEqual([]);
  url.value = undefined;
  await nextTick();
  current.resolve([comment]);
  await nextTick();
  expect(getInlineComments.mock.calls[1][3].aborted).toBe(true);
  expect(state.comments.value).toEqual([]);
  url.value = "https://gitlab.com/group/repo/-/merge_requests/3";
  await nextTick();
  expect(getInlineComments).toHaveBeenLastCalledWith(
    "https://gitlab.com/group/repo",
    3,
    revision.value,
    expect.any(AbortSignal),
  );
  expect(state.comments.value).toEqual([comment]);
  const refreshing = deferred<InlineComment[]>();
  getInlineComments.mockReturnValueOnce(refreshing.promise);
  count.value++;
  await nextTick();
  expect(state.loading.value).toBe(true);
  expect(state.comments.value).toEqual([comment]);
  refreshing.resolve([]);
  await nextTick();
  expect(state.comments.value).toEqual([]);
  getInlineComments.mockRejectedValueOnce(new Error("Provider unavailable"));
  count.value++;
  await nextTick();
  expect(state.error.value).toBe("Provider unavailable");
  expect(state.comments.value).toEqual([]);
  state.reload();
  await nextTick();
  expect(state.comments.value).toEqual([comment]);
  const reads = getInlineComments.mock.calls.length;
  count.value = 0;
  await nextTick();
  expect(getInlineComments).toHaveBeenCalledTimes(reads);
  expect(state.comments.value).toEqual([]);
  count.value = 1;
  await nextTick();
  expect(getInlineComments).toHaveBeenCalledTimes(reads + 1);
});
