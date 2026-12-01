import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CachedFileReport,
  FileReport,
  PullReport,
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { createPinia, disposePinia } from "pinia";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { createApp, effectScope, nextTick } from "vue";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../src/api/http";
import { apiKey } from "../src/api/injection";
import { currentDescriptionStatus } from "../src/review/pull-reviews";
import { usePullWorkspace } from "../src/review/pull-workspace";
import { usePreferences } from "../src/stores/preferences";
import { useSession } from "../src/stores/session";
import { useWorkspace } from "../src/stores/workspace";
import { useWorkspaceProfile } from "../src/stores/workspace-profile";

const repo = "https://github.com/example/first";
const pr: PullSummary = {
  number: 7,
  title: "Change",
  author: "Reviewer",
  source: "topic",
  target: "main",
  headCommit: "a",
};
const report = {
  level: "low",
  scores: fixtureScores(1),
  summary: "Updated text.\n\nOnly the wording changes.",
} satisfies PullReport;
function data(revision: string): ReviewedPullDetails {
  return {
    title: pr.title,
    description: "",
    revision,
    snapshot: `snapshot-${revision}`,
    files: { items: [{ path: "a.ts", status: "modified" }], truncated: false },
    commits: { items: [], truncated: false },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function launch() {
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: () => {} });
  const api = new HttpApiClient(vi.fn());
  vi.spyOn(api, "listPullRequests").mockResolvedValue({
    items: [pr],
    more: false,
  });
  vi.spyOn(api, "getOpenPull").mockResolvedValue({ ...pr, headCommit: "b" });
  const getDetails = vi
    .spyOn(api, "getPullDetails")
    .mockResolvedValue(data("a"));
  const summarise = vi.spyOn(api, "summarisePull").mockResolvedValue(report);
  const pinia = createPinia();
  const app = createApp({}).provide(apiKey, api).use(pinia);
  useWorkspace(pinia).repositories = [repo];
  const session = useSession(pinia);
  session.status = { mode: "github", login: "reviewer" };
  const prefs = usePreferences(pinia);
  const scope = effectScope();
  onTestFinished(() => {
    scope.stop();
    disposePinia(pinia);
    vi.unstubAllGlobals();
  });
  function mountRepository(url: string) {
    const controller = scope.run(() =>
      app.runWithContext(() => usePullWorkspace(url)),
    );
    assert.isDefined(controller);
    return controller;
  }
  return {
    controller: mountRepository(repo),
    mountRepository,
    prefs,
    session,
    getDetails,
    summarise,
    api,
  };
}

it("remembers collapsed file groups per PR until that PR starts another review", async () => {
  const { controller, prefs } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  expect(controller.collapsedFileGroups.value).toEqual([]);
  controller.collapsedFileGroups.value = ["Code", "Configuration"];
  await controller.refreshDetails();
  expect(controller.collapsedFileGroups.value).toEqual([
    "Code",
    "Configuration",
  ]);
  const other = { ...pr, number: pr.number + 1 };
  await controller.open(other);
  expect(controller.collapsedFileGroups.value).toEqual([]);
  controller.collapsedFileGroups.value = ["Code"];
  await controller.open(pr);
  expect(controller.collapsedFileGroups.value).toEqual([
    "Code",
    "Configuration",
  ]);
  await controller.pullReviews.value?.review(pr.number);
  expect(controller.collapsedFileGroups.value).toEqual([]);
  await controller.open(other);
  expect(controller.collapsedFileGroups.value).toEqual(["Code"]);
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    controller.collapsedFileGroups.value = ["private-group"];
    expect(info.mock.calls.map(([line]) => JSON.parse(line).action)).toEqual([
      "toggleFileGroup",
      "toggleFileGroup",
    ]);
    expect(JSON.stringify(info.mock.calls)).not.toContain("private-group");
  } finally {
    info.mockRestore();
  }
});

it("restores filters per repository after switching and reopening, and forgets cleared or removed filters", async () => {
  const other = "https://github.com/example/second";
  const path = join(tmpdir(), `hodges-filters-${randomUUID()}.sqlite`);
  let db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    rmSync(path);
  });
  const saved = () => workspacePreferences(db.scope("profile"));
  for (const url of [repo, other])
    saved().update({ changes: { repository: { action: "add", url } } });
  async function reopen() {
    const app = launch();
    vi.spyOn(app.api, "getPreferences").mockImplementation(async () =>
      saved().read(),
    );
    vi.spyOn(app.api, "updatePreferences").mockImplementation(async (update) =>
      saved().update(update),
    );
    await useWorkspaceProfile().load();
    const first = app.controller.pullQueue.value;
    const second = app.mountRepository(other).pullQueue.value;
    assert.isDefined(first);
    assert.isDefined(second);
    return { first, second, workspace: useWorkspace() };
  }
  const { first, second, workspace } = await reopen();
  await workspace.selectRepository(repo);
  await first.setTags([
    { field: "author", value: pr.author },
    { field: "number", value: pr.number },
    { field: "risk", value: "Not reviewed" },
  ]);
  await workspace.selectRepository(other);
  await second.setTags([{ field: "title", value: "private-no-match" }]);
  await workspace.selectRepository(repo);
  expect(first.filteredItems.value).toEqual([pr]);
  expect(second.filteredItems.value).toEqual([]);
  db.close();
  db = new SqliteStore(path);
  const restored = await reopen();
  expect(restored.first.tags.value).toEqual(first.tags.value);
  expect(restored.first.tags.value).toHaveLength(3);
  expect(restored.second.tags.value).toEqual([
    { field: "title", value: "private-no-match" },
  ]);
  await restored.first.setTags([]);
  await restored.workspace.forget(other);
  await restored.workspace.remember(other);
  expect(saved().read()?.pullFilters).toEqual({});
});

it("polls only the selected repository at the saved interval without starting a review", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { controller, prefs, mountRepository, api, summarise, session } =
    launch();
  const other = "https://github.com/example/second";
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  const second = mountRepository(other);
  const list = vi.mocked(api.listPullRequests);
  const targets = () => list.mock.calls.map(([url]) => url);
  await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
  expect(targets()).toEqual([repo]);
  list.mockResolvedValueOnce({
    items: [{ ...pr, hasComments: true }],
    more: false,
  });
  await vi.advanceTimersByTimeAsync(1);
  expect(targets()).toEqual([repo, repo]);
  expect(controller.pullQueue.value?.items.value[0].hasComments).toBe(true);

  prefs.pullRefreshMinutes = 1;
  settings.selectedRepository = other;
  await vi.advanceTimersByTimeAsync(59_999);
  expect(targets()).toEqual([repo, repo, other]);
  await vi.advanceTimersByTimeAsync(1);
  expect(targets()).toEqual([repo, repo, other, other]);
  expect(second.pullQueue.value?.notice.value).toBeUndefined();
  prefs.autoRefreshPulls = false;
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(list).toHaveBeenCalledTimes(4);
  await second.pullQueue.value?.refresh();
  expect(list).toHaveBeenCalledTimes(5);
  prefs.autoRefreshPulls = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(list).toHaveBeenCalledTimes(6);
  session.status = { mode: "signed-out" };
  await vi.advanceTimersByTimeAsync(60_000);
  expect(list).toHaveBeenCalledTimes(6);
  expect(summarise).not.toHaveBeenCalled();
});

it("doesn't overlap a slow poll or continue its pages after switching repositories", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { controller, prefs, mountRepository, api } = launch();
  prefs.pullRefreshMinutes = 1;
  const list = vi.mocked(api.listPullRequests);
  const pending = deferred<Awaited<ReturnType<typeof api.listPullRequests>>>();
  list.mockReturnValueOnce(pending.promise);
  await vi.advanceTimersByTimeAsync(3 * 60_000);
  expect(list).toHaveBeenCalledTimes(2);
  await controller.pullQueue.value?.refresh();
  expect(list).toHaveBeenCalledTimes(2);
  const other = "https://github.com/example/second";
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  settings.selectedRepository = other;
  mountRepository(other);
  pending.resolve({
    items: [{ ...pr, title: "Discard this stale page" }],
    more: true,
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(list.mock.calls.map(([url, page]) => [url, page])).toEqual([
    [repo, 1],
    [repo, 1],
    [other, 1],
    [other, 1],
  ]);
  expect(controller.pullQueue.value?.items.value).toEqual([pr]);
});

it.each(["automatic", "manual"])(
  "keeps the %s PR review on its own row when another PR is opened",
  async (trigger) => {
    const { controller, getDetails, summarise } = launch();
    const first = deferred<PullReviewResult>();
    onTestFinished(() => first.resolve({ ...report, revision: "a" }));
    summarise.mockReturnValueOnce(first.promise);
    const reviews = controller.pullReviews.value;
    assert.isDefined(reviews);
    if (trigger === "automatic") await controller.open(pr);
    else {
      getDetails.mockResolvedValueOnce({
        ...data("a"),
        cached: { files: [], pull: report },
      });
      await controller.open(pr);
      void reviews.review(pr.number);
    }

    const other = { ...pr, number: 8, title: "Another reviewed PR" };
    const saved = { ...report, summary: "Other review." };
    getDetails.mockResolvedValue({
      ...data("b"),
      title: other.title,
      cached: { files: [], pull: saved },
    });
    await controller.open(other);
    expect(controller.selected.value?.number).toBe(other.number);
    expect(controller.details.value?.title).toBe(other.title);
    expect(summarise.mock.calls.map((call) => call[1])).toEqual([pr.number]);
    expect(summarise.mock.calls[0][2].aborted).toBe(false);
    summarise.mock.calls[0][7]?.({ kind: "synthesis", revision: "a" });
    expect(reviews.states.get(pr.number)?.phase).toBe("running");
    expect(reviews.states.get(other.number)?.phase).toBeUndefined();

    first.resolve({ ...report, revision: "a" });
    await vi.waitFor(() =>
      expect(reviews.states.get(pr.number)?.report).toEqual(report),
    );
    expect(reviews.states.get(other.number)?.report).toEqual(saved);
  },
);

it("keeps a head commit review on its PR even when it finishes while another PR opens", async () => {
  const { controller, getDetails, summarise } = launch();
  const head = "a".repeat(40);
  const commit = deferred<PullReviewResult>();
  onTestFinished(() => commit.resolve({ ...report, revision: head }));
  summarise.mockReturnValueOnce(commit.promise);
  getDetails.mockResolvedValueOnce({
    ...data("a"),
    headCommit: head,
    cached: { files: [], pull: report },
  });
  await controller.open(pr);
  void controller.commitReviews.value?.review();
  const next = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(next.promise);
  const opening = controller.open({ ...pr, number: 8 });
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  expect(controller.commitsByPull.get(pr.number)?.current.phase).toBe(
    "running",
  );
  expect(controller.commitReviews.value).toBeUndefined();
  commit.resolve({ ...report, revision: head });
  await vi.waitFor(() =>
    expect(controller.commitsByPull.get(pr.number)?.current.report).toEqual(
      report,
    ),
  );
  next.resolve({ ...data("b"), cached: { files: [], pull: report } });
  await opening;
  expect(summarise.mock.calls.map((call) => [call[1], call[3]])).toEqual([
    [pr.number, { commit: head }],
  ]);
});

it("withholds progress and results for a newer revision until matching details are loaded", async () => {
  const { controller, getDetails, summarise } = launch();
  const finished = deferred<PullReviewResult>();
  const refreshed = deferred<ReviewedPullDetails>();
  getDetails
    .mockResolvedValueOnce(data("a"))
    .mockReturnValueOnce(refreshed.promise);
  summarise.mockReturnValueOnce(finished.promise);
  await controller.open(pr);
  const state = () => controller.pullReviews.value?.states.get(pr.number);
  const file = {
    path: "a.ts",
    fingerprint: "b",
    report: { ...report, findings: [] },
  };
  const progress = summarise.mock.calls[0][7];
  assert.isDefined(progress);
  progress({ kind: "file-done", file, revision: "b" });
  progress({
    kind: "checking-description",
    report,
    revision: "b",
    headCommit: "b",
    key: "key",
  });
  expect(controller.details.value?.revision).toBe("a");
  expect(state()?.report).toBeUndefined();
  expect(controller.fileReviews.value?.completed.size).toBe(0);
  finished.resolve({
    ...report,
    revision: "b",
    headCommit: "b",
    fileReviews: [file],
  });
  await vi.waitFor(() => expect(getDetails).toHaveBeenCalledTimes(2));
  expect(state()?.report).toBeUndefined();
  refreshed.resolve({
    ...data("b"),
    headCommit: "b",
    cached: { pull: report, files: [file] },
  });
  await vi.waitFor(() => expect(controller.details.value?.revision).toBe("b"));
  expect(state()?.report).toEqual(report);
  expect(controller.fileReviews.value?.completed.get("a.ts")).toEqual(file);
  expect(summarise).toHaveBeenCalledTimes(1);
});

it("shows the verdict for a PR description edited without a new commit", async () => {
  const { controller, getDetails, summarise } = launch();
  const checked = {
    ...report,
    descriptionCheck: { key: "after", verdict: "Clear" as const },
  };
  getDetails
    .mockResolvedValueOnce({
      ...data("a"),
      description: "Old text.",
      descriptionKey: "before",
    })
    .mockResolvedValue({
      ...data("a"),
      description: "Edited text.",
      descriptionKey: "after",
      cached: { files: [], pull: checked },
    });
  summarise.mockResolvedValueOnce({ ...checked, revision: "a" });
  await controller.open(pr);
  await vi.waitFor(() => {
    expect(controller.details.value?.description).toBe("Edited text.");
    expect(
      currentDescriptionStatus(
        controller.pullReviews.value?.states.get(pr.number),
        controller.details.value?.descriptionKey,
      ),
    ).toBe("Clear");
  });
  expect(summarise).toHaveBeenCalledOnce();
});

it("resumes only a missing description check on open and keeps the saved overview and head review visible", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  const key = "a".repeat(64);
  const head = "b".repeat(40);
  const saved = {
    ...report,
    coverage: { reviewed: 1, listed: 1, partialDiffs: 0, listTruncated: false },
  };
  const checked = {
    ...saved,
    descriptionCheck: { key, verdict: "Clear" as const },
  };
  const details = {
    ...data("a"),
    description: "Updated text.",
    descriptionKey: key,
    headCommit: head,
    cached: { files: [], pull: saved, commits: [{ id: head, report }] },
  };
  getDetails.mockResolvedValue(details);
  prefs.autoSummarise = false;
  await controller.open(pr);
  expect(summarise).not.toHaveBeenCalled();
  const finish = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(finish.promise);
  prefs.autoSummarise = true;
  await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
  expect(summarise.mock.calls[0][6]).toMatchObject({
    fresh: false,
    resumeDescription: key,
  });
  const state = () => controller.pullReviews.value?.states.get(pr.number);
  expect(currentDescriptionStatus(state(), key)).toBe("Checking");
  expect(state()?.report).toEqual(saved);
  expect(controller.commitReviews.value?.current.report).toEqual(report);
  finish.resolve({ ...checked, revision: "a", headCommit: head });
  await vi.waitFor(() =>
    expect(currentDescriptionStatus(state(), key)).toBe("Clear"),
  );
  for (const pull of [
    checked,
    { ...checked, descriptionCheck: { key, verdict: null } },
    { ...saved, previous: true as const },
    { ...saved, coverage: { ...saved.coverage, reviewed: 0 } },
  ]) {
    getDetails.mockResolvedValueOnce({
      ...details,
      cached: { ...details.cached, pull },
    });
    await controller.open(pr);
  }
  expect(summarise).toHaveBeenCalledOnce();
});

it("does not reassess a changed file on opening it when new-head reviews are disabled", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoReviewNewHead = false;
  const file = {
    path: "a.ts",
    fingerprint: "old",
    report: { ...report, findings: [] },
  };
  getDetails.mockResolvedValue({
    ...data("b"),
    cached: { outdatedHead: "a", files: [file] },
  });
  await controller.open(pr);
  const reviews = controller.fileReviews.value;
  assert.isDefined(reviews);
  const change = {
    path: file.path,
    kind: "patch",
    patch: "+new",
    partial: false,
    fingerprint: "new",
    status: "modified",
  } as const;
  reviews.displayed(change);
  expect(reviews.completed.get(file.path)?.report.previous).toBe(true);
  expect(summarise).not.toHaveBeenCalled();
  summarise.mockResolvedValueOnce(file.report);
  controller.selectedFile.value = file.path;
  const reviewing = reviews.review(file.path, change);
  expect(controller.selectedFile.value).toBeUndefined();
  await reviewing;
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    { path: file.path, fingerprint: "new" },
  ]);
});

it("reloads stale file evidence without resubmitting it or automatically reviewing the new diff", async () => {
  const { controller, api, getDetails, summarise } = launch();
  const path = "a.ts";
  const saved = {
    path,
    fingerprint: "old",
    report: { ...report, findings: [] },
  };
  const old = {
    path,
    kind: "patch",
    patch: "+old",
    fingerprint: "old",
    status: "modified",
    partial: false,
    revision: "a",
  } as const;
  const latest = { ...old, patch: "+new", fingerprint: "new", revision: "b" };
  const preview = vi
    .spyOn(api, "getFileChange")
    .mockResolvedValueOnce(old)
    .mockResolvedValueOnce(latest);
  getDetails
    .mockResolvedValueOnce({
      ...data("a"),
      cached: { pull: report, files: [saved] },
    })
    .mockRejectedValueOnce(new Error("Provider unavailable"))
    .mockResolvedValueOnce({ ...data("b"), cached: { files: [saved] } });
  await controller.open(pr);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const displayed = await files.preview(path);
  summarise.mockRejectedValueOnce(new StaleFileDiffError());
  await files.review(path, displayed);
  expect(files.states.get(path)?.kind).toBe("stale");
  expect(files.completed.get(path)?.report.previous).toBe(true);
  await files.review(path, displayed);
  await controller.refreshDetails(path);
  expect(controller.detailError.value).toBe("Provider unavailable");
  await controller.retryDetails();
  expect(controller.selectedFile.value).toBe(path);
  const current = controller.fileReviews.value;
  assert.isDefined(current);
  const updated = await current.preview(path);
  expect(updated).toEqual(latest);
  current.displayed(updated);
  expect(preview).toHaveBeenCalledTimes(2);
  expect(summarise).toHaveBeenCalledOnce();
  summarise.mockResolvedValueOnce(saved.report);
  await current.review(path, updated);
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    { path, fingerprint: "old" },
    { path, fingerprint: "new" },
  ]);
});

it("replaces an in-flight review once when Refresh PR detects a different head", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  expect(controller.details.value?.revision).toBe("a");
  expect(summarise).not.toHaveBeenCalled();

  // Enabling auto on the open PR starts a review which the changed head invalidates.
  const stale = deferred<PullReport>();
  summarise.mockReturnValueOnce(stale.promise);
  controller.selectedFile.value = "a.ts";
  prefs.autoSummarise = true;
  await nextTick();
  expect(summarise).toHaveBeenCalledOnce();
  expect(controller.selectedFile.value).toBe("a.ts");
  getDetails.mockResolvedValue(data("b"));
  summarise.mockResolvedValueOnce({ ...report, revision: "b" });
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.selected.value?.headCommit).toBe("b");
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise.mock.calls[0][2].aborted).toBe(true);
  stale.resolve(report);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  await controller.pullQueue.value?.refresh(pr.number);
  expect(summarise).toHaveBeenCalledTimes(2);
  expect(summarise.mock.calls[1][6]).toMatchObject({
    fresh: false,
    snapshot: "snapshot-b",
  });
});

it.each(["pane", "queue"])(
  "keeps the active %s review and file pane when the queue catches up to the displayed revision",
  async (origin) => {
    const { controller, api, getDetails, summarise } = launch();
    const pushed = { ...pr, headCommit: "b", version: "pushed" };
    getDetails.mockResolvedValue({
      ...data("b"),
      headCommit: "b",
      version: "pushed",
    });
    const pending = deferred<PullReviewResult>();
    summarise.mockReturnValue(pending.promise);
    if (origin === "queue") {
      void controller.pullReviews.value?.review(pr.number);
      await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
      summarise.mock.calls[0][7]?.({
        kind: "files-listed",
        revision: "b",
        total: 1,
      });
    }
    await controller.open(pr);
    controller.selectedFile.value = "a.ts";
    vi.mocked(api.getOpenPull).mockResolvedValue(pushed);
    await controller.pullQueue.value?.refresh(pr.number);
    expect(controller.selected.value?.headCommit).toBe("b");
    expect(controller.selectedFile.value).toBe("a.ts");
    expect(getDetails).toHaveBeenCalledOnce();
    expect(summarise).toHaveBeenCalledOnce();
    expect(summarise.mock.calls[0][2].aborted).toBe(false);
    pending.resolve({ ...report, revision: "b" });
  },
);

it.each(["single PR", "poll"])(
  "reloads an Azure description-only edit on %s refresh without starting or repeatedly invalidating a review",
  async (mode) => {
    const { controller, api, getDetails, summarise, prefs } = launch();
    prefs.autoSummarise = false;
    const prefix = "x".repeat(400);
    getDetails
      .mockResolvedValueOnce({
        ...data("a"),
        description: `${prefix}old`,
        descriptionVersion: "old",
      })
      .mockResolvedValue({
        ...data("a"),
        description: `${prefix}new`,
        descriptionVersion: "new",
      });
    await controller.open(pr);
    vi.mocked(api.getOpenPull).mockResolvedValue({
      ...pr,
      descriptionVersion: "new",
    });
    await controller.pullQueue.value?.refresh(
      mode === "single PR" ? pr.number : undefined,
    );
    expect(controller.details.value?.description).toBe(`${prefix}new`);
    await controller.pullQueue.value?.refresh();
    await controller.pullQueue.value?.refresh(pr.number);
    expect(getDetails).toHaveBeenCalledTimes(2);
    expect(summarise).not.toHaveBeenCalled();
  },
);

it("does not let late open details replace or review the superseded revision", async () => {
  const { controller, getDetails, summarise } = launch();
  const old = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(old.promise).mockResolvedValue(data("b"));
  summarise.mockResolvedValueOnce({ ...report, revision: "b" });
  const opening = controller.open(pr);
  await nextTick();
  await controller.pullQueue.value?.refresh(pr.number);
  old.resolve(data("a"));
  await opening;
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise).toHaveBeenCalledOnce();
  expect(summarise.mock.calls[0][6]?.snapshot).toBe("snapshot-b");
});

it.each(["single PR", "poll"])(
  "closes the selected PR and cancels its review when a %s refresh finds it closed",
  async (mode) => {
    const { controller, api, summarise } = launch();
    const pending = deferred<PullReviewResult>();
    summarise.mockReturnValueOnce(pending.promise);
    await controller.open(pr);
    controller.selectedFile.value = "a.ts";
    vi.mocked(api.getOpenPull).mockResolvedValueOnce(null);
    if (mode === "single PR") {
      await controller.pullQueue.value?.refresh(pr.number);
    } else {
      vi.mocked(api.listPullRequests).mockResolvedValueOnce({
        items: [],
        more: false,
      });
      await controller.pullQueue.value?.refresh(
        undefined,
        new AbortController().signal,
      );
    }
    pending.resolve({ ...report, revision: "a" });
    await nextTick();
    expect(controller.selected.value).toBeUndefined();
    expect(controller.details.value).toBeUndefined();
    expect(controller.selectedFile.value).toBeUndefined();
    expect(controller.pullReviews.value?.states.has(pr.number)).toBe(false);
    expect(summarise.mock.calls[0][2].aborted).toBe(true);
  },
);

it.each([
  [true, true],
  [true, false],
  [false, true],
])(
  "polls a new commit on the open PR (automatic reviews %s, re-review new head %s)",
  async (auto, newHead) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { controller, api, getDetails, prefs, summarise } = launch();
    prefs.autoSummarise = auto;
    prefs.autoReviewNewHead = newHead;
    getDetails.mockResolvedValueOnce({
      ...data("a"),
      cached: { files: [], pull: report },
    });
    await controller.open(pr);
    expect(summarise).not.toHaveBeenCalled();
    getDetails.mockResolvedValue(data("b"));
    summarise.mockResolvedValue({ ...report, revision: "b" });
    vi.mocked(api.listPullRequests).mockResolvedValue({
      items: [
        { ...pr, headCommit: "b" },
        { ...pr, number: 8 },
      ],
      more: false,
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(controller.details.value?.revision).toBe("b");
    expect(
      summarise.mock.calls.map((call) => [call[1], call[6]?.snapshot]),
    ).toEqual(auto && newHead ? [[pr.number, "snapshot-b"]] : []);
  },
);

it("closes an open pane missing from the first complete list after changing review settings", async () => {
  const { controller, api, prefs } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  vi.mocked(api.getOpenPull).mockResolvedValueOnce(null);
  vi.mocked(api.listPullRequests).mockResolvedValueOnce({
    items: [],
    more: false,
  });
  prefs.reviewLength = "long";
  await vi.waitFor(() => expect(controller.selected.value).toBeUndefined());
  expect(controller.details.value).toBeUndefined();
});

it("does not start a review for a new head after the user has left its pane", async () => {
  const { controller, api, getDetails, summarise } = launch();
  getDetails.mockResolvedValue({
    ...data("a"),
    cached: { files: [], pull: report },
  });
  await controller.open(pr);
  const pushed = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(pushed.promise);
  await controller.pullQueue.value?.refresh(pr.number);
  const other = { ...pr, number: 8 };
  await controller.open(other);
  pushed.resolve(data("b"));
  await nextTick();
  vi.mocked(api.getOpenPull).mockResolvedValueOnce(null);
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.selected.value?.number).toBe(other.number);
  expect(controller.details.value?.revision).toBe("a");
  expect(summarise).not.toHaveBeenCalled();
});

it.each([
  [true, true],
  [false, true],
  [true, false],
] as const)(
  "recognises an outdated saved review on open (automatic reviews %s, re-review new head %s)",
  async (auto, newHead) => {
    const { controller, prefs, getDetails, summarise } = launch();
    prefs.autoSummarise = auto;
    prefs.autoReviewNewHead = newHead;
    const outdatedHead = "a".repeat(40),
      headCommit = "b".repeat(40);
    const state = () => controller.pullReviews.value?.states.get(pr.number);
    getDetails.mockResolvedValue({
      ...data("new"),
      headCommit,
      cached: {
        files: [
          {
            path: "a.ts",
            fingerprint: "saved",
            report: { ...report, findings: [], previous: true },
          },
        ],
        outdatedHead,
        pull: { ...report, previous: true },
      },
    });
    const reviewing = deferred<PullReviewResult>();
    summarise.mockReturnValueOnce(reviewing.promise);
    await controller.open(pr);
    expect(state()?.outdatedHead).toBe(outdatedHead);
    if (!auto || !newHead) {
      expect(summarise).not.toHaveBeenCalled();
      expect(state()?.report?.previous).toBe(true);
      void controller.pullReviews.value?.review(pr.number);
    }
    expect(summarise).toHaveBeenCalledTimes(1);
    expect(summarise.mock.lastCall?.[6]).toMatchObject({
      fresh: false,
      snapshot: "snapshot-new",
    });
    expect(
      controller.fileReviews.value?.completed.get("a.ts")?.report.previous,
    ).toBe(true);
    expect(state()?.report).toBeUndefined();
    reviewing.resolve({ ...report, revision: "new", headCommit });
    await vi.waitFor(() => expect(state()?.report).toEqual(report));
    expect(state()?.outdatedHead).toBeUndefined();
    controller.close();
    // A settings-only fallback is not evidence that the head changed.
    getDetails.mockResolvedValue({
      ...data("new"),
      headCommit,
      cached: { files: [], pull: { ...report, previous: true } },
    });
    await controller.open(pr);
    expect(summarise).toHaveBeenCalledTimes(1);
  },
);

it("keeps the out-of-date notice when the saved report is unavailable and a manual retry fails or is cancelled", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoReviewNewHead = false;
  const outdatedHead = "a".repeat(40);
  getDetails.mockResolvedValue({
    ...data("new"),
    headCommit: "b".repeat(40),
    cached: { files: [], outdatedHead },
  });
  await controller.open(pr);
  expect(summarise).not.toHaveBeenCalled();
  const reviews = controller.pullReviews.value;
  assert.isDefined(reviews);
  summarise.mockRejectedValueOnce(new Error("Review failed"));
  await reviews.review(pr.number);
  expect(reviews.states.get(pr.number)).toMatchObject({
    outdatedHead,
    error: "Review failed",
  });
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  controller.selectedFile.value = "a.ts";
  const retry = reviews.review(pr.number);
  expect(controller.selectedFile.value).toBeUndefined();
  controller.cancelReview(pr.number);
  pending.resolve(report);
  await retry;
  expect(reviews.states.get(pr.number)?.outdatedHead).toBe(outdatedHead);
  expect(reviews.states.get(pr.number)?.report).toBeUndefined();
});

it("does not restore a stale commit pill when opening details races a new queue review", async () => {
  const { controller, getDetails, summarise, prefs } = launch();
  prefs.autoSummarise = false;
  const headCommit = "f".repeat(40);
  const stale = {
    ...data("tip"),
    headCommit,
    cached: { files: [], commits: [{ id: headCommit, report }] },
  };
  const waiting = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(waiting.promise).mockResolvedValueOnce({
    ...data("tip"),
    headCommit,
    cached: { files: [], pull: report, commitHistory: stale.cached.commits },
  });

  const opening = controller.open(pr);
  summarise.mockResolvedValueOnce({ ...report, revision: "tip", headCommit });
  await controller.pullReviews.value?.review(pr.number);
  waiting.resolve(stale);
  await opening;
  expect(controller.commitReviews.value?.current.report).toBeUndefined();
  expect(controller.commitReviews.value?.history).toEqual(stale.cached.commits);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
});

it("does not cancel a running commit retry when delayed details contain its earlier error", async () => {
  const { controller, getDetails, summarise, prefs } = launch();
  prefs.autoSummarise = false;
  const head = "e".repeat(40);
  getDetails.mockResolvedValueOnce({ ...data("tip"), headCommit: head });
  await controller.open(pr);
  summarise.mockRejectedValueOnce(new Error("Earlier failure"));
  const commits = controller.commitsByPull.get(pr.number);
  assert.isDefined(commits);
  await commits.review();
  await vi.waitFor(() => expect(commits.current.error).toBe("Earlier failure"));
  const stale = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(stale.promise);
  const opening = controller.open(pr);
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  const retry = commits.review();
  stale.resolve({
    ...data("tip"),
    headCommit: head,
    cached: { files: [], commits: [{ id: head, error: "Earlier failure" }] },
  });
  await opening;
  expect(commits.current.phase).toBe("running");
  expect(summarise.mock.lastCall?.[2].aborted).toBe(false);
  pending.resolve({ ...report, revision: head });
  await retry;
  expect(commits.current.report).toEqual(report);
});

it("lists conversations by current review identity, not the file path or original commit", async () => {
  const { controller, prefs, getDetails } = launch();
  prefs.autoSummarise = false;
  const stable: CachedFileReport = {
    path: "a.ts",
    fingerprint: "unchanged",
    report: {
      level: "low",
      scores: fixtureScores(1),
      findings: [],
      summary: "A",
      chatId: "stable",
    },
  };
  const changed = {
    ...stable,
    path: "b.ts",
    report: { ...stable.report, chatId: "old-file" },
  };
  const first = {
    ...data("a"),
    headCommit: "a",
    files: {
      items: [stable, changed].map(({ path }) => ({
        path,
        status: "modified",
      })),
      truncated: false,
    },
    cached: {
      files: [stable, changed],
      pull: { ...report, chatId: "old-pr" },
      commits: [{ id: "a", report: { ...report, chatId: "old-commit" } }],
    },
  };
  getDetails.mockResolvedValueOnce(first);
  await controller.open(pr);
  expect(controller.currentChatIds.value).toEqual(
    new Set(["stable", "old-file", "old-pr", "old-commit"]),
  );
  getDetails.mockResolvedValueOnce({
    ...first,
    revision: "b",
    headCommit: "b",
    cached: {
      files: [
        stable,
        { ...changed, report: { ...changed.report, previous: true } },
      ],
      outdatedHead: "a",
      pull: { ...report, previous: true, chatId: "old-pr" },
      commitHistory: first.cached.commits,
      commits: [{ id: "b", report: { ...report, chatId: "current-commit" } }],
    },
  });
  await controller.open({ ...pr, headCommit: "b" });
  expect(controller.currentChatIds.value).toEqual(
    new Set(["stable", "current-commit"]),
  );
  controller.fileReviews.value?.completed.set(changed.path, {
    ...changed,
    fingerprint: "changed",
    report: { ...changed.report, chatId: "new-file" },
  });
  expect(controller.currentChatIds.value).toEqual(
    new Set(["stable", "new-file", "current-commit"]),
  );
  controller.close();
  expect(controller.currentChatIds.value).toBeUndefined();
});

it("clears previous file results on a fresh review and ignores stale progress after cancellation", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const cached: CachedFileReport = {
    path: "a.ts",
    fingerprint: "old",
    report: {
      summary: "Changed job handling.",
      level: "risky",
      scores: fixtureScores(3),
      findings: [
        {
          area: "correctness",
          kind: "failure",
          side: "after",
          startLine: 1,
          endLine: 1,
          comment: "The job remains pending.",
        },
      ],
    },
  };
  getDetails.mockResolvedValue({
    ...data("a"),
    cached: { pull: report, files: [cached] },
  });
  await controller.open(pr);
  const host = deferred<PullReport>();
  summarise.mockReturnValueOnce(host.promise);
  const reviews = controller.pullReviews.value;
  controller.selectedFile.value = cached.path;
  const reviewing = reviews?.review(pr.number);
  expect(controller.selectedFile.value).toBeUndefined();
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  const row = () => controller.fileReviews.value?.completed.get(cached.path);
  progress({ kind: "file-start", revision: "older", path: cached.path });
  expect(row()).toBeUndefined();
  expect(summarise.mock.lastCall?.[6]?.fresh).toBe(true);
  progress({ kind: "file-start", revision: "a", path: cached.path });
  reviews?.cancel(pr.number);
  host.resolve(report);
  await reviewing;
  expect(row()).toBeUndefined();
});

it("keeps an in-flight refresh metadata-only if automatic reviews become enabled", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  const refreshed = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(refreshed.promise);
  await controller.pullQueue.value?.refresh(pr.number);
  refreshed.resolve(data("b"));
  prefs.autoSummarise = true;
  await nextTick();
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise).not.toHaveBeenCalled();
});

it("keeps commit assessments manual and shows progress for the selected commit", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  const commit = "d".repeat(40);
  getDetails.mockResolvedValue({
    ...data("tip"),
    headCommit: commit,
    commits: {
      items: [{ id: commit, message: "One change" }],
      truncated: false,
    },
  });
  prefs.autoSummarise = true;
  summarise.mockResolvedValueOnce({
    ...report,
    revision: "tip",
    headCommit: commit,
  });
  await controller.open(pr);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  const reviews = controller.commitReviews.value;
  assert.isDefined(reviews);
  expect(reviews.current.report).toBeUndefined();
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
  const result = { ...report, summary: "Commit only", revision: commit };
  summarise.mockResolvedValueOnce(result);
  await reviews.review();
  expect(summarise.mock.lastCall?.[3]).toEqual({ commit });
  expect(reviews.current.report?.summary).toBe(result.summary);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
  const late = deferred<typeof result>();
  summarise.mockReturnValueOnce(late.promise);
  controller.selectedFile.value = "a.ts";
  const running = reviews.review();
  expect(controller.selectedFile.value).toBeUndefined();
  await reviews.review();
  expect(reviews.current.report).toBeUndefined();
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  expect(reviews.progressLabel).toBe("Loading commit changes");
  progress({ kind: "files-listed", revision: commit, total: 2 });
  progress({ kind: "file-unavailable", revision: commit, path: "one.ts" });
  expect(reviews.progressLabel).toBe("Commit files checked: 1 of 2");
  progress({ kind: "synthesis", revision: commit });
  expect(reviews.progressLabel).toBe("Writing the commit summary");
  expect(summarise).toHaveBeenCalledTimes(3);
  controller.close();
  expect(summarise.mock.lastCall?.[2].aborted).toBe(true);
  late.resolve({ ...result, summary: "Stale" });
  await running;
  progress({ kind: "files-listed", revision: commit, total: 2 });
  expect(reviews.progressLabel).toBeUndefined();
  expect(reviews.current.report).toBeUndefined();
  expect(reviews.history[0].report.summary).toBe(result.summary);
});

it("does not start a commit review after PR synthesis or when reopening a saved PR", async () => {
  const { controller, getDetails, summarise } = launch();
  const commit = "e".repeat(40);
  const details = {
    ...data("tip"),
    headCommit: commit,
    commits: { items: [{ id: commit, message: "A change" }], truncated: false },
  };
  getDetails.mockResolvedValue(details);
  const overall = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(overall.promise);
  await controller.open(pr);
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  progress({ kind: "files-listed", total: 1, revision: "tip" });
  progress({
    kind: "file-done",
    revision: "tip",
    file: {
      path: "a.ts",
      fingerprint: "f",
      report: {
        summary: "File change.",
        scores: report.scores,
        level: report.level,
        findings: [],
      },
    },
  });
  progress({ kind: "synthesis", revision: "tip" });
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
  overall.resolve({ ...report, revision: "tip", headCommit: commit });
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  controller.close();
  getDetails.mockResolvedValue({
    ...details,
    cached: {
      files: [],
      pull: report,
    },
  });
  await controller.open(pr);
  expect(controller.commitReviews.value?.current.report).toBeUndefined();
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
});

it("reviews only the provider head even when it is not the last listed commit", async () => {
  const { controller, getDetails, summarise } = launch();
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  getDetails.mockResolvedValue({
    ...data("tip"),
    headCommit: second,
    commits: {
      items: [second, first, "c".repeat(40)].map((id) => ({ id, message: id })),
      truncated: false,
    },
    cached: { pull: report, files: [], commitHistory: [{ id: first, report }] },
  });
  summarise.mockResolvedValueOnce({ ...report, revision: second });
  await controller.open(pr);
  expect(summarise).not.toHaveBeenCalled();
  await controller.commitReviews.value?.review();
  expect(
    controller.commitReviews.value?.history.find(({ id }) => id === first)
      ?.report,
  ).toEqual(report);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    { commit: second },
  ]);
});

it("clears the commit tab rating immediately, never using audit ratings during or after a failed run", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const head = "1".repeat(40);
  const history = [
    {
      id: "2".repeat(40),
      report: {
        ...report,
        level: "dangerous" as const,
        scores: fixtureScores(4),
      },
    },
  ];
  getDetails.mockResolvedValue({
    ...data("tip"),
    headCommit: head,
    cached: {
      files: [],
      pull: report,
      commits: [{ id: head, report }],
      commitHistory: history,
    },
  });
  await controller.open(pr);
  const reviews = controller.commitReviews.value;
  assert.isDefined(reviews);
  expect(reviews.current.report?.level).toBe("low");
  const pending = deferred<PullReviewResult>();
  summarise
    .mockResolvedValueOnce({ ...report, revision: "tip", headCommit: head })
    .mockReturnValueOnce(pending.promise);
  const running = controller.pullReviews.value?.review(pr.number);
  expect(reviews.current.report).toBeUndefined();
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.report,
  ).toBeUndefined();
  await running;
  expect(reviews.current.phase).toBeUndefined();
  void reviews.review();
  expect(reviews.current.phase).toBe("running");
  expect(reviews.current.report).toBeUndefined();
  pending.resolve({ ...report, revision: head });
  await vi.waitFor(() => expect(reviews.current.report?.level).toBe("low"));
  summarise.mockRejectedValueOnce(new Error("Could not review"));
  await reviews.review();
  expect(reviews.current).toEqual({ error: "Could not review" });
  expect(reviews.history.map(({ report }) => report.level)).toEqual([
    "low",
    "dangerous",
  ]);
  expect(controller.pullReviews.value?.states.get(pr.number)?.level).toBe(
    "low",
  );
});

it("does not retry a cancelled review or start a commit review for a title-only refresh", async () => {
  const { controller, api, getDetails, summarise } = launch();
  const commit = "c".repeat(40);
  getDetails.mockResolvedValue({
    ...data("tip"),
    commits: { items: [{ id: commit, message: "Change" }], truncated: false },
  });
  summarise.mockRejectedValueOnce(new Error("Synthesis failed"));
  await controller.open(pr);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.error).toBe(
      "Synthesis failed",
    ),
  );
  const retry = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(retry.promise);
  const reviewing = controller.pullReviews.value?.review(pr.number);
  controller.cancelReview(pr.number);
  retry.resolve({ ...report, revision: "tip", headCommit: commit });
  await reviewing;
  getDetails.mockResolvedValue({
    ...data("tip"),
    commits: { items: [{ id: commit, message: "Change" }], truncated: false },
    cached: { files: [], pull: report },
  });
  vi.mocked(api.getOpenPull).mockResolvedValueOnce({
    ...pr,
    title: "Edited title",
  });
  await controller.pullQueue.value?.refresh(pr.number);
  await nextTick();
  expect(controller.commitReviews.value?.current.report).toBeUndefined();
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    undefined,
    undefined,
  ]);
});

it("keeps a running PR and a manually queued commit on their original models when preferences change", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.concurrentReviews = 1;
  const models = useWorkspaceProfile().settings.models;
  const head = "b".repeat(40);
  getDetails.mockResolvedValue({ ...data("tip"), headCommit: head });
  const overall = deferred<PullReviewResult>();
  const commit = deferred<PullReviewResult>();
  summarise
    .mockReturnValueOnce(overall.promise)
    .mockReturnValueOnce(commit.promise);
  await controller.open(pr);
  const first = summarise.mock.calls[0];
  void controller.commitReviews.value?.review();
  models.github = "lead,second";
  expect(controller.pullReviews.value?.states.get(pr.number)?.phase).toBe(
    "files",
  );
  expect(first[2].aborted).toBe(false);
  first[7]?.({
    kind: "checking-description",
    report,
    key: "key",
    headCommit: head,
    revision: "tip",
  });
  expect(controller.commitReviews.value?.current.phase).toBe("queued");
  overall.resolve({ ...report, revision: "tip", headCommit: head });
  await vi.waitFor(() =>
    expect(controller.commitReviews.value?.current.phase).toBe("running"),
  );
  models.github = "third";
  expect(
    summarise.mock.calls.map((call) => [call[3], call[4], call[2].aborted]),
  ).toEqual([
    [undefined, undefined, false],
    [{ commit: head }, undefined, false],
  ]);
  expect(getDetails).toHaveBeenCalledOnce();
  commit.resolve({ ...report, revision: head });
  await vi.waitFor(() =>
    expect(controller.commitReviews.value?.current.report).toMatchObject({
      ...report,
      previous: true,
    }),
  );
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.report,
  ).toMatchObject({ ...report, previous: true });
  await controller.pullReviews.value?.review(pr.number);
  expect(summarise.mock.calls.map((c) => c[4])).toEqual([
    undefined,
    undefined,
    "third",
  ]);
});

it("keeps manual file work and queued PRs, and captures the new panel for subsequent reviews", async () => {
  const { controller, prefs, summarise } = launch();
  prefs.autoSummarise = false;
  prefs.concurrentReviews = 1;
  const models = useWorkspaceProfile().settings.models;
  models.github = "original";
  await controller.open(pr);
  const change = {
    kind: "patch",
    path: "a.ts",
    status: "modified",
    patch: "+a",
    fingerprint: "a",
    partial: false,
  } as const;
  const file = { ...report, findings: [] };
  const pending = deferred<typeof file>();
  summarise.mockReturnValueOnce(pending.promise);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const running = files.review(change.path, change);
  const queued = controller.pullReviews.value?.review(8);
  models.github = "new,peer";
  expect(controller.fileReviews.value).toBe(files);
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  const next = controller.pullReviews.value?.review(9);
  pending.resolve(file);
  await Promise.all([running, queued, next]);
  expect(files.completed.get(change.path)?.report).toEqual({
    ...file,
    previous: true,
  });
  expect(summarise.mock.calls.map((c) => [c[1], c[4]])).toEqual([
    [7, "original"],
    [8, "original"],
    [9, "new,peer"],
  ]);
  summarise.mockResolvedValueOnce(file);
  await files.review(change.path, change);
  expect(summarise.mock.lastCall?.[4]).toBe("new,peer");
  expect(files.completed.get(change.path)?.report.previous).toBeUndefined();
});

it("keeps background PR progress in its repository without launching a head review", async () => {
  const { controller, mountRepository, getDetails, summarise } = launch();
  const other = "https://github.com/example/second";
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  const overall = deferred<PullReviewResult>();
  const head = "c".repeat(40);
  summarise.mockReturnValueOnce(overall.promise);
  await controller.open(pr);
  const [, , signal, , , , , progress] = summarise.mock.calls[0];
  settings.selectedRepository = other;
  const second = mountRepository(other);
  const saved = { ...report, summary: "Review in the second repository." };
  getDetails.mockResolvedValueOnce({
    ...data("b"),
    cached: { files: [], pull: saved },
  });
  await second.open(pr);
  expect(signal.aborted).toBe(false);
  progress?.({
    kind: "checking-description",
    report,
    key: "key",
    headCommit: head,
    revision: "a",
  });
  expect(
    summarise.mock.calls.map(([url, number, , target]) => [
      url,
      number,
      target,
    ]),
  ).toEqual([[repo, pr.number, undefined]]);
  expect(second.pullReviews.value?.states.get(pr.number)).toMatchObject({
    report: saved,
  });
  expect(
    second.pullReviews.value?.states.get(pr.number)?.phase,
  ).toBeUndefined();
  expect(second.commitsByPull.size).toBe(0);
  settings.selectedRepository = repo;
  await nextTick();
  expect(controller.pullReviews.value?.states.get(pr.number)?.phase).toBe(
    "description",
  );
  overall.resolve({ ...report, revision: "a", headCommit: head });
  await vi.waitFor(() =>
    expect(
      controller.pullReviews.value?.states.get(pr.number)?.phase,
    ).toBeUndefined(),
  );
  expect(summarise).toHaveBeenCalledOnce();
});

it("keeps a standalone file review attached to its repository across a dropdown change", async () => {
  const { controller, prefs, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const done = deferred<FileReport>();
  summarise.mockReturnValueOnce(done.promise);
  const change = {
    kind: "patch",
    path: "a.ts",
    status: "modified",
    patch: "+a",
    partial: false,
    fingerprint: "only-here",
  } as const;
  const pending = files.review(change.path, change);
  const other = "https://github.com/example/second";
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  settings.selectedRepository = other;
  await nextTick();
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  const file = { ...report, findings: [] };
  done.resolve(file);
  await pending;
  expect(files.completed.get(change.path)?.report).toEqual(file);
});

it("reloads idle details for a model change but still drops pending work on sign-out", async () => {
  const { controller, prefs, session, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  const late = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(late.promise);
  useWorkspaceProfile().settings.models.github = "another-model";
  await nextTick();
  expect(getDetails).toHaveBeenLastCalledWith(
    repo,
    pr.number,
    "another-model",
    "medium",
  );
  expect(controller.selected.value?.number).toBe(pr.number);
  const active = deferred<PullReport>();
  summarise.mockReturnValueOnce(active.promise);
  const running = controller.pullReviews.value?.review(pr.number);
  session.status = { mode: "signed-out" };
  expect(summarise.mock.calls[0][2].aborted).toBe(true);
  late.resolve(data("old-repo"));
  active.resolve({ ...report, model: "stale" });
  await running;
  expect(controller.selected.value).toBeUndefined();
  expect(controller.details.value).toBeUndefined();
  expect(session.reviewModel).toBeUndefined();
  expect(summarise).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "marks the PR report previous after a file review until a replacement starts (automatic reviews: %s)",
  async (enabled) => {
    const { controller, prefs, getDetails, summarise } = launch();
    prefs.autoSummarise = enabled;
    getDetails.mockResolvedValue({
      ...data("a"),
      cached: { pull: report, files: [] },
    });
    await controller.open(pr);
    expect(summarise).not.toHaveBeenCalled();
    const replacement = deferred<PullReport>();
    summarise
      .mockResolvedValueOnce({
        level: report.level,
        scores: report.scores,
        summary: report.summary,
        findings: [],
      })
      .mockReturnValueOnce(replacement.promise);
    await controller.fileReviews.value?.review("a.ts", {
      path: "a.ts",
      kind: "patch",
      status: "modified",
      patch: "a",
      fingerprint: "a",
      partial: false,
    });
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      enabled ? undefined : { ...report, previous: true },
    );
    expect(summarise.mock.calls.map((call) => call[3]?.path)).toEqual(
      enabled ? ["a.ts", undefined] : ["a.ts"],
    );
    replacement.resolve(report);
  },
);
