import type {
  BranchComparison,
  BranchHead,
  BranchReview,
} from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { expect, it, onTestFinished, vi } from "vitest";
import { nextTick } from "vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { deferred, launch, repo, report } from "../workspace/fixture";

const topic = "release/topic";
const other = "other";
function snapshot(branch: string, commit: string): BranchComparison {
  return {
    branch,
    head: commit.repeat(40),
    revision: commit.repeat(64),
    defaultBranch: "main",
    base: "e".repeat(40),
    mergeBase: "e".repeat(40),
    files: {
      items: [{ path: "config.ts", status: "added", partial: false }],
      truncated: false,
    },
    commits: { items: [], truncated: false },
  };
}

async function setup(names = [topic]) {
  const { controller, api, prefs, mountRepository } = launch();
  const profile = useWorkspaceProfile();
  profile.ready = true;
  const tips = new Map(names.map((name) => [name, "a"]));
  const value = (name: string) => snapshot(name, tips.get(name) ?? "a");
  const head = vi
    .spyOn(api, "getBranchHead")
    .mockImplementation(async (_, name) => ({
      head: value(name).head,
      mayRestore: false,
    }));
  const target = vi
    .spyOn(api, "getBranchTarget")
    .mockResolvedValue({ name: "main", head: "e".repeat(40) });
  const compare = vi
    .spyOn(api, "getBranchComparison")
    .mockImplementation(async (_, name) => value(name));
  const run = vi
    .spyOn(api, "reviewBranch")
    .mockImplementation(async (_, __, revision) => ({
      revision,
      overview: report,
      files: [],
    }));
  profile.settings.selectedBranches = { [repo]: names };
  await vi.waitFor(() => {
    expect(head).toHaveBeenCalledTimes(names.length);
    expect(controller.pullQueue.value?.busy.value).toBeUndefined();
  });
  return {
    tips,
    value,
    head,
    target,
    compare,
    run,
    branches: controller.branches,
    prefs,
    profile,
    mountRepository,
    refresh: () => controller.pullQueue.value?.refresh(),
  };
}

it("establishes cheap baselines, then reviews only changed explicitly selected branches without changing panes", async () => {
  const { tips, branches, value, head, compare, run, refresh } = await setup([
    topic,
    other,
  ]);
  expect(compare).not.toHaveBeenCalled();
  await refresh();
  expect(run).not.toHaveBeenCalled();
  const open = value(other);
  compare.mockResolvedValueOnce({
    ...open,
    cached: { files: [], overview: report },
  });
  await branches.open(other);
  tips.set(topic, "b");
  await refresh();
  await refresh();
  expect(new Set(head.mock.calls.map(([, name]) => name))).toEqual(
    new Set([topic, other]),
  );
  expect(compare.mock.calls.map(([, name]) => name)).toEqual([other, topic]);
  expect(
    run.mock.calls.map(([url, name, revision]) => [url, name, revision]),
  ).toEqual([[repo, topic, value(topic).revision]]);
  expect(branches.card(topic).level).toBe(report.level);
  expect(branches.comparison.value?.branch).toBe(other);
});

it.each(["autoSummarise", "autoReviewNewHead"] as const)(
  "marks a changed branch without model work when %s is off, including on reopen",
  async (preference) => {
    const { tips, branches, prefs, compare, run, refresh } = await setup();
    prefs[preference] = false;
    tips.set(topic, "b");
    await refresh();
    expect(branches.card(topic).status).toBe("New commits");
    expect(compare).not.toHaveBeenCalled();
    await branches.open(topic);
    expect(run).not.toHaveBeenCalled();
    expect(branches.comparison.value?.head).toBe("b".repeat(40));
    await branches.runReview();
    expect(run).toHaveBeenCalledOnce();
  },
);

it("doesn't mistake a base-only comparison change for a pushed commit", async () => {
  const { branches, value, compare, run } = await setup();
  const before = value(topic);
  compare
    .mockResolvedValueOnce({
      ...before,
      cached: { files: [], overview: report },
    })
    .mockResolvedValueOnce({
      ...before,
      base: "c".repeat(40),
      revision: "c".repeat(64),
    });

  await branches.open(topic);
  await branches.refresh();
  expect(branches.review.value).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});

it("applies both automatic switches from one save and remembers the push across review profiles", async () => {
  const { tips, branches, prefs, profile, run, refresh } = await setup();
  prefs.autoSummarise = false;
  tips.set(topic, "b");
  await refresh();
  await branches.open(topic);
  Object.assign(profile.settings, {
    autoSummarise: true,
    autoReviewNewHead: false,
  });
  await nextTick();
  expect(run).not.toHaveBeenCalled();

  prefs.reviewGuidance = "Explain who can see this change.";
  await vi.waitFor(() => expect(branches.reading.value).toBe(false));
  branches.close();
  profile.settings.models.github = "another-model";
  await nextTick();
  expect(branches.card(topic).status).toBe("New commits");
  await branches.open(topic);
  expect(run).not.toHaveBeenCalled();
  prefs.autoReviewNewHead = true;
  await vi.waitFor(() =>
    expect(branches.review.value?.revision).toBe("b".repeat(64)),
  );
  expect(run).toHaveBeenCalledOnce();
});

it("refreshes the named card without changing the open pane or reviewing an unchanged branch", async () => {
  const { branches, tips, compare, run, value } = await setup([topic, other]);
  const visible = value(other);
  compare.mockResolvedValueOnce({
    ...visible,
    cached: { files: [], overview: report },
  });
  await branches.open(other);
  const pending = deferred<BranchComparison>();
  compare.mockReturnValueOnce(pending.promise);
  const refresh = branches.refresh(topic);
  expect(branches.card(topic).refreshing).toBe(true);
  pending.resolve(value(topic));
  await refresh;
  expect(branches.card(topic)).toMatchObject({
    refreshing: false,
    files: "1 file",
    status: "Not reviewed",
  });
  expect(run).not.toHaveBeenCalled();
  tips.set(topic, "b");
  await branches.refresh(topic);
  expect(run.mock.calls.map(([, name, revision]) => [name, revision])).toEqual([
    [topic, value(topic).revision],
  ]);
  expect(branches.comparison.value?.branch).toBe(other);
});

it("discards late progress and completion and starts one replacement for a push during review", async () => {
  const { tips, branches, run, value, compare, refresh } = await setup();
  const previous = deferred<BranchReview>();
  const latest = deferred<BranchReview>();
  run.mockReturnValueOnce(previous.promise).mockReturnValueOnce(latest.promise);
  await branches.open(topic);
  const [, , revision, signal, , , , progress] = run.mock.calls[0];
  await refresh();
  expect(signal.aborted).toBe(false);
  expect(compare).toHaveBeenCalledOnce();
  tips.set(topic, "b");
  await refresh();
  expect(signal.aborted).toBe(true);
  const next = value(topic).revision;
  expect(branches.comparison.value?.revision).toBe(next);
  progress?.({ kind: "file-start", revision, path: "stale" });
  previous.resolve({ revision, overview: report, files: [] });
  await refresh();
  expect(branches.hostFiles.value.size).toBe(0);
  expect(branches.review.value).toBeUndefined();
  expect(run.mock.calls.map(([, , r]) => r)).toEqual([revision, next]);
  expect(run.mock.calls[1][3].aborted).toBe(false);
  latest.resolve({ revision: next, overview: report, files: [] });
  await vi.waitFor(() => expect(branches.review.value?.revision).toBe(next));
});

it("ignores an older tip when the pane already accepted and reviewed a newer comparison", async () => {
  const { branches, head, tips, refresh, run } = await setup();
  const old = deferred<BranchHead>();
  head.mockReturnValueOnce(old.promise);
  const polling = refresh();
  tips.set(topic, "b");
  await branches.open(topic);
  expect(head.mock.lastCall?.[2].aborted).toBe(true);
  old.resolve({ head: "a".repeat(40), mayRestore: false });
  await polling;
  await refresh();
  expect(branches.review.value?.revision).toBe("b".repeat(64));
  expect(run).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "doesn't restore a revision rejected by its in-flight review (comparison moved: %s)",
  async (moved) => {
    const { tips, value, branches, run, compare } = await setup();
    const ending = deferred<void>();
    const old = value(topic);
    run.mockImplementationOnce(async () => {
      await ending.promise;
      throw new StaleFileDiffError("The branch moved. Refresh.");
    });
    await branches.open(topic);
    const pending = deferred<BranchComparison>();
    compare.mockReturnValueOnce(pending.promise);
    const refresh = branches.refresh();
    ending.resolve();
    await vi.waitFor(() => expect(branches.error.value).toContain("moved"));
    if (moved) tips.set(topic, "b");
    pending.resolve(value(topic));
    await refresh;
    if (moved) {
      expect(branches.error.value).toBe("");
      expect(run.mock.calls.map(([, , revision]) => revision)).toEqual([
        old.revision,
        value(topic).revision,
      ]);
      expect(branches.comparison.value?.revision).toBe(value(topic).revision);
    } else {
      expect(branches.comparison.value).toBeUndefined();
      expect(run).toHaveBeenCalledOnce();
    }
  },
);

it.each([false, true])(
  "confirms a racing second push before admitting its comparison (still current: %s)",
  async (current) => {
    const { tips, value, branches, compare, run, refresh } = await setup();
    const pending = deferred<BranchComparison>();
    tips.set(topic, "b");
    compare.mockReturnValueOnce(pending.promise);
    const refreshing = refresh();
    await vi.waitFor(() => expect(compare).toHaveBeenCalledOnce());
    tips.set(topic, "c");
    pending.resolve(current ? value(topic) : snapshot(topic, "a"));
    await refreshing;
    if (current) expect(run).toHaveBeenCalledOnce();
    else {
      expect(branches.card(topic).status).toBe("Refresh failed");
      expect(run).not.toHaveBeenCalled();
    }
    await refresh();
    expect(run.mock.calls.map(([, , revision]) => revision)).toEqual([
      value(topic).revision,
    ]);
  },
);

it("checks branches on the saved interval only while active and rejects a poll completed after polling is disabled", async () => {
  const { tips, head, run, prefs, profile, mountRepository, refresh } =
    await setup();
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  prefs.pullRefreshMinutes = 1;
  tips.set(topic, "b");
  const late = deferred<BranchHead>();
  head.mockReturnValueOnce(late.promise);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(head).toHaveBeenCalledTimes(2);
  prefs.autoRefreshPulls = false;
  expect(head.mock.lastCall?.[2].aborted).toBe(true);
  late.resolve({ head: "b".repeat(40), mayRestore: false });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(run).not.toHaveBeenCalled();
  await refresh();
  expect(run).toHaveBeenCalledOnce();
  prefs.autoRefreshPulls = true;
  tips.set(topic, "c");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(run.mock.calls.map(([, , revision]) => revision)).toEqual([
    "b".repeat(64),
    "c".repeat(64),
  ]);
  const second = "https://github.com/example/second";
  profile.settings.repositories = [repo, second];
  profile.settings.selectedBranches = { [repo]: [topic], [second]: [other] };
  mountRepository(second);
  profile.settings.selectedRepository = second;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(head.mock.calls.slice(-2).map(([url, name]) => [url, name])).toEqual([
    [second, other],
    [second, other],
  ]);
});

it("removing and readding a branch discards the old comparison read and establishes a new baseline", async () => {
  const { branches, tips, profile, compare, run, value, refresh } =
    await setup();
  const late = deferred<BranchComparison>();
  tips.set(topic, "b");
  compare.mockReturnValueOnce(late.promise);
  const pending = refresh();
  await vi.waitFor(() => expect(compare).toHaveBeenCalledOnce());
  profile.settings.selectedBranches = {};
  profile.settings.selectedBranches = { [repo]: [topic] };
  expect(compare.mock.calls[0][2].aborted).toBe(true);
  late.resolve(value(topic));
  await pending;
  await refresh();
  expect(run).not.toHaveBeenCalled();
  expect(branches.card(topic).status).toBeUndefined();
});
