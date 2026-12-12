import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  FileReport,
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { nextTick } from "vue";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { useWorkspace } from "../../src/workspace/workspace";
import { data, deferred, launch, pr, repo, report } from "./fixture";

it("closes old review panes and cancels outstanding work across repositories before clearing the host cache", async () => {
  const { controller, prefs, api, mountRepository, summarise } = launch();
  const workspace = useWorkspace();
  const other = "https://github.com/example/second";
  workspace.repositories = [repo, other];
  prefs.autoSummarise = false;
  await controller.open(pr);
  const second = mountRepository(other);
  const job = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(job.promise);
  const old = second.pullReviews.value;
  const running = old?.review(pr.number);
  const signal = summarise.mock.calls[0][2];
  vi.spyOn(api, "clearReviewData").mockImplementation(async () => {
    expect(signal.aborted).toBe(true);
    expect(controller.selected.value).toBeUndefined();
    expect(controller.pullReviews.value).toBeUndefined();
    expect(second.pullReviews.value).toBeUndefined();
  });
  await workspace.clearReviewData();
  job.resolve(report);
  await running;
  expect(second.pullReviews.value).toBeDefined();
  expect(second.pullReviews.value?.states.size).toBe(0);
  expect(controller.details.value).toBeUndefined();
  expect(workspace.connectedRepositories).toEqual([repo, other]);
  expect(summarise).toHaveBeenCalledTimes(1);
});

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
  const records = captureActivity(webActivity);
  controller.collapsedFileGroups.value = ["private-group"];
  expect(records.map((record) => record.action)).toEqual([
    "toggleFileGroup",
    "toggleFileGroup",
  ]);
  expect(JSON.stringify(records)).not.toContain("private-group");
});

it("restores each repository's filters and sort after switching and reopening, and forgets removed repositories' choices", async () => {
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
    vi.spyOn(app.api, "connectRepository").mockImplementation(
      async ({ url }) => url,
    );
    vi.spyOn(app.api, "getPreferences").mockImplementation(async () =>
      saved().read(),
    );
    vi.spyOn(app.api, "updatePreferences").mockImplementation(async (update) =>
      saved().update(update),
    );
    await useWorkspaceProfile().load();
    const first = app.controller.pullQueue.value;
    const otherController = app.mountRepository(other);
    const second = otherController.pullQueue.value;
    assert.isDefined(first);
    assert.isDefined(second);
    return {
      first,
      second,
      firstSort: app.controller.listSort,
      secondSort: otherController.listSort,
      workspace: useWorkspace(),
    };
  }
  const { first, second, firstSort, secondSort, workspace } = await reopen();
  await workspace.selectRepository(repo);
  await firstSort.setSort({ field: "risk", direction: "descending" });
  await first.setTags([
    { field: "author", value: pr.author },
    { field: "number", value: pr.number },
    { field: "risk", value: "Not reviewed" },
  ]);
  await workspace.selectRepository(other);
  await secondSort.setSort({ field: "author", direction: "ascending" });
  await second.setTags([{ field: "title", value: "private-no-match" }]);
  await workspace.selectRepository(repo);
  expect(first.filteredItems.value).toEqual([pr]);
  expect(second.filteredItems.value).toEqual([]);
  db.close();
  db = new SqliteStore(path);
  const restored = await reopen();
  expect(restored.firstSort.selection.value).toEqual({
    field: "risk",
    direction: "descending",
  });
  expect(restored.secondSort.selection.value).toEqual({
    field: "author",
    direction: "ascending",
  });
  expect(restored.first.tags.value).toEqual(first.tags.value);
  expect(restored.first.tags.value).toHaveLength(3);
  expect(restored.second.tags.value).toEqual([
    { field: "title", value: "private-no-match" },
  ]);
  await restored.first.setTags([]);
  await restored.workspace.forget(other);
  await restored.workspace.connectRepository({ auth: "github", url: other });
  expect(saved().read()?.pullFilters).toEqual({});
  expect(saved().read()?.pullSorts).toEqual({
    [repo]: { field: "risk", direction: "descending" },
  });
});

it("persists file risk choices by repository and PR and reports save failures without changing the filter", async () => {
  const otherRepo = "https://github.com/private-example/private-other";
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const storage = () => workspacePreferences(db.scope("profile"));
  for (const url of [repo, otherRepo])
    storage().update({ changes: { repository: { action: "add", url } } });
  async function reopen() {
    const app = launch();
    vi.spyOn(app.api, "getPreferences").mockImplementation(async () =>
      storage().read(),
    );
    const put = vi
      .spyOn(app.api, "updatePreferences")
      .mockImplementation(async (input) => storage().update(input));
    await useWorkspaceProfile().load();
    app.prefs.autoSummarise = false;
    return { ...app, put };
  }
  const { controller, put, mountRepository } = await reopen();
  await controller.open(pr);
  const first = controller.fileRiskFilter;
  const logs = captureActivity(webActivity);
  await first.save("medium+");
  await controller.open({ ...pr, number: pr.number + 1 });
  expect(first.selection.value).toBe("all");
  await first.save("low");
  const other = mountRepository(otherRepo);
  await other.open(pr);
  expect(other.fileRiskFilter.selection.value).toBe("all");
  put.mockRejectedValueOnce(new Error("private-save-failure"));
  await other.fileRiskFilter.save("risky");
  expect(other.fileRiskFilter.error.value).toContain("private-save-failure");
  expect(other.fileRiskFilter.selection.value).toBe("all");
  const events = logs.filter((event) => event.action === "filterFilesByRisk");
  expect(events.map((event) => event.outcome)).toEqual([
    "started",
    "completed",
    "started",
    "completed",
    "started",
    "failed",
  ]);
  expect(JSON.stringify(events)).not.toMatch(/private-|https:|medium|risky/);

  const reopened = (await reopen()).controller;
  await reopened.open(pr);
  expect(reopened.fileRiskFilter.selection.value).toBe("medium+");
  await reopened.fileRiskFilter.save("all");
  expect(storage().read()?.fileRiskFilters).toEqual([
    { url: repo, number: pr.number + 1, filter: "low" },
  ]);
  expect(() =>
    storage().update({
      changes: {
        fileRiskFilter: { url: repo, number: pr.number, filter: "unrated+" },
      },
    }),
  ).toThrow("Invalid file risk filter");
  storage().update({
    changes: { repository: { action: "remove", url: repo } },
  });
  expect(storage().read()?.fileRiskFilters).toEqual([]);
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
    key: "key",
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
