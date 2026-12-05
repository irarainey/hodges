import type { Walkthrough } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { expect, it, vi } from "vitest";
import { effectScope } from "vue";
import { webActivity } from "../../../src/api/activity";
import { useWalkthroughStep } from "../../../src/review/overview/walkthrough";

const trace: Walkthrough = {
  head: "a".repeat(40),
  revision: "saved-comparison",
  steps: [
    {
      title: "Start at save",
      explanation: "The caller saves the draft.",
      path: "private/caller.ts",
      side: "context",
      line: 3,
    },
    {
      title: "Keep the draft",
      explanation: "Failure leaves the draft intact.",
      path: "private/editor.ts",
      side: "after",
      line: 4,
    },
    {
      title: "Read the caller",
      explanation: "The caller propagates the error.",
      path: "private/source.ts",
      side: "unchanged",
      line: 5,
    },
  ],
};
const diff = (path: string): FileChange => ({
  kind: "patch",
  path,
  status: "modified",
  revision: trace.revision,
  fingerprint: "private-fingerprint",
  patch: "@@ -1,2 +3,2 @@\n context\n-old\n+new",
  partial: false,
});
it("loads only the selected evidence, ignores late reads and logs terminal outcomes without private data", async () => {
  let release!: (value: FileChange) => void;
  const preview = vi
    .fn<(p: string) => Promise<FileChange>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(diff(trace.steps[1].path))
    .mockRejectedValueOnce(new Error("private-provider-error"));
  const sink = vi.fn();
  const old = webActivity.setSink(sink);
  const scope = effectScope();
  try {
    const state = scope.run(() =>
      useWalkthroughStep({
        walkthrough: trace,
        repository: "https://github.com/private-org/private-repo",
        number: 73,
        preview,
      }),
    );
    expect.assert(state);
    expect(preview).not.toHaveBeenCalled();
    const pending = state.select(0);
    await state.select(1);
    release(diff(trace.steps[0].path));
    await pending;
    expect(state.index.value).toBe(1);
    expect(state.view.value).toMatchObject({
      kind: "diff",
      rows: expect.arrayContaining([
        { after: 4, hunk: 0, text: "+new", selected: true },
      ]),
    });
    await state.select(2);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(state.view.value?.kind).toBe("source");
    await state.select(0);
    expect(state.view.value).toMatchObject({
      kind: "error",
      message: "private-provider-error",
    });
    expect(sink.mock.calls.map(([r]) => r.outcome)).toEqual([
      "started",
      "cancelled",
      "started",
      "completed",
      "started",
      "completed",
      "started",
      "failed",
    ]);
    expect(JSON.stringify(sink.mock.calls)).not.toContain("private");
  } finally {
    scope.stop();
    webActivity.setSink(old);
  }
});

it("doesn't silently jump to a different file, revision or nearby line", async () => {
  const original = diff(trace.steps[0].path);
  for (const change of [
    { ...original, path: "other.ts" },
    { ...original, revision: "new comparison" },
    { ...original, patch: "@@ -3 +3 @@\n-old\n+new" },
  ]) {
    const scope = effectScope();
    try {
      const state = scope.run(() =>
        useWalkthroughStep({
          walkthrough: trace,
          repository: "https://github.com/example/repo",
          number: 1,
          preview: async () => change,
        }),
      );
      expect.assert(state);
      await state.select(0);
      expect(state.view.value?.kind).toBe("error");
    } finally {
      scope.stop();
    }
  }
});
