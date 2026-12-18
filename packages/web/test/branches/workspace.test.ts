import type {
  BranchComparison,
  BranchPage,
  BranchReview,
  FileReport,
} from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { deferred, launch, pr, repo, report } from "../workspace/fixture";

const other = "https://github.com/example/second";
const topic = "private/topic";
function comparison(branch: string): BranchComparison {
  return {
    branch,
    defaultBranch: "main",
    head: "a".repeat(40),
    base: "b".repeat(40),
    mergeBase: "c".repeat(40),
    revision: branch === topic ? "a".repeat(64) : "b".repeat(64),
    files: {
      items: [
        {
          path: "a.ts",
          status: "added",
          partial: false,
          patch: "+a",
          fingerprint: "f".repeat(64),
        },
      ],
      truncated: false,
    },
    commits: { items: [], truncated: false },
  };
}

it("loads every page on open and closes only after an explicit pick is saved", async () => {
  const {
    controller: { branches },
    api,
    mountRepository,
  } = launch();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = workspacePreferences(db.scope("profile"));
  for (const url of [repo, other])
    store.update({ changes: { repository: { action: "add", url } } });
  store.update({ changes: { selectedRepository: repo } });
  vi.spyOn(api, "getPreferences").mockImplementation(async () => store.read());
  const put = vi
    .spyOn(api, "updatePreferences")
    .mockImplementation(async (input) => store.update(input));
  const list = vi
    .spyOn(api, "listBranches")
    .mockResolvedValueOnce({
      defaultBranch: "main",
      branches: ["main", "release"],
      more: true,
    })
    .mockResolvedValueOnce({
      defaultBranch: "main",
      branches: ["release", topic],
      more: false,
    });
  const profile = useWorkspaceProfile();
  await profile.load();
  const second = mountRepository(other).branches;
  expect(list).not.toHaveBeenCalled();
  const picker = branches.picker;
  await picker.open();
  expect(list.mock.calls.map(([url, page]) => [url, page])).toEqual([
    [repo, 1],
    [repo, 2],
  ]);
  expect(picker.names.value).toEqual([topic, "release"]);
  await branches.save("main", "add");
  await branches.save("not-listed", "add");
  expect(put).not.toHaveBeenCalled();
  const logs = captureActivity(webActivity);
  picker.choose(topic);
  put.mockRejectedValueOnce(new Error("private-add-failure"));
  await branches.save(picker.choice.value, "add");
  expect(picker.opened.value).toBe(true);
  expect(picker.choice.value).toBe(topic);
  expect(branches.saveError.value).toContain("private-add-failure");
  await branches.save(picker.choice.value, "add");
  expect(picker.opened.value).toBe(false);
  expect(picker.choice.value).toBe("");
  expect(put).toHaveBeenCalledWith({
    changes: { selectedBranch: { url: repo, name: topic, action: "add" } },
  });
  expect(store.read()?.selectedBranches).toEqual({ [repo]: [topic] });
  expect(second.names.value).toEqual([]);
  put.mockRejectedValueOnce(new Error("private-save-failure"));
  await branches.save(topic, "remove");
  expect(branches.saveError.value).toContain("private-save-failure");
  expect(branches.names.value).toEqual([topic]);
  await branches.save(topic, "remove");
  expect(store.read()?.selectedBranches).toEqual({});
  expect(put).toHaveBeenLastCalledWith({
    changes: { selectedBranch: { url: repo, name: topic, action: "remove" } },
  });
  expect(logs.map(({ action, outcome }) => `${action}:${outcome}`)).toEqual([
    "selectBranch:started",
    "selectBranch:failed",
    "selectBranch:started",
    "selectBranch:completed",
    "removeBranch:started",
    "removeBranch:failed",
    "removeBranch:started",
    "removeBranch:completed",
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/private|https:|release/);
});

it("filters loaded branches locally and clears the selection when typing again", async () => {
  const {
    controller: { branches },
    api,
  } = launch();
  const list = vi.spyOn(api, "listBranches").mockResolvedValue({
    defaultBranch: "main",
    branches: ["main", topic, "fix/Topic-42", "release"],
    more: false,
  });
  const { picker } = branches;
  await picker.open();
  picker.search("OPiC");
  expect(picker.matches.value).toEqual(["fix/Topic-42", topic]);
  picker.choose("release");
  expect(picker.choice.value).toBe("");
  picker.choose("fix/Topic-42");
  expect(picker.choice.value).toBe("fix/Topic-42");
  picker.search("not-listed");
  expect(picker.matches.value).toEqual([]);
  expect(picker.choice.value).toBe("");
  picker.choose("not-listed");
  expect(picker.choice.value).toBe("");
  picker.search("");
  expect(picker.matches.value).toEqual(["fix/Topic-42", topic, "release"]);
  expect(list).toHaveBeenCalledOnce();
});

it.each([
  "https://gitlab.com/example/project",
  "https://dev.azure.com/example/project/_git/repo",
])("ignores an abandoned page and can browse branches at %s", async (url) => {
  const {
    api,
    controller: { branches },
    mountRepository,
    session,
  } = launch();
  const settings = useWorkspaceProfile().settings;
  assert.isNotNull(session.status);
  session.status.connectedRepositories = [repo, url];
  settings.repositories = [repo, url];
  const pending = deferred<BranchPage>();
  const list = vi
    .spyOn(api, "listBranches")
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({
      defaultBranch: "trunk",
      branches: ["another"],
      more: true,
      cursor: "private/cursor+1",
    })
    .mockResolvedValueOnce({
      defaultBranch: "trunk",
      branches: [topic],
      more: false,
    });
  const loading = branches.picker.open();
  settings.selectedRepository = url;
  const { picker } = mountRepository(url).branches;
  await picker.open();
  expect(list.mock.calls.slice(1).map(([repo, page]) => [repo, page])).toEqual([
    [url, 1],
    [url, "private/cursor+1"],
  ]);
  expect(picker.names.value).toEqual(["another", topic]);
  expect(list.mock.calls[0][2].aborted).toBe(true);
  pending.resolve({ defaultBranch: "main", branches: [topic], more: false });
  await loading;
  expect(branches.picker.names.value).toEqual([]);
  expect(branches.picker.opened.value).toBe(false);
});

it("reloads against a changed comparison target without starting a review and never lists the target against itself", async () => {
  const {
    controller: { branches },
    api,
    prefs,
  } = launch();
  const { settings } = useWorkspaceProfile();
  prefs.autoSummarise = false;
  vi.spyOn(api, "getBranchHead").mockResolvedValue({
    head: "a".repeat(40),
    mayRestore: false,
  });
  const compare = vi
    .spyOn(api, "getBranchComparison")
    .mockImplementation(async (_, name) => ({
      ...comparison(name),
      defaultBranch:
        settings.repositoryPreferences[repo]?.defaultBranch ?? "main",
    }));
  const run = vi.spyOn(api, "reviewBranch");
  settings.selectedBranches = { [repo]: [topic, "release"] };
  await branches.open(topic);
  settings.repositoryPreferences = { [repo]: { defaultBranch: "release" } };
  await vi.waitFor(() =>
    expect(branches.comparison.value?.defaultBranch).toBe("release"),
  );
  expect(branches.names.value).toEqual([topic]);
  expect(settings.selectedBranches[repo]).toEqual([topic, "release"]);
  expect(branches.card(topic).target).toBe("release");
  settings.repositoryPreferences = { [repo]: { defaultBranch: topic } };
  await vi.waitFor(() => expect(branches.selected.value).toBeUndefined());
  expect(branches.names.value).toEqual(["release"]);
  expect(compare).toHaveBeenCalledTimes(2);
  expect(run).not.toHaveBeenCalled();
});

it("stops a repeated cursor and lets the user retry without presenting a partial list", async () => {
  const {
    api,
    controller: {
      branches: { picker },
    },
  } = launch();
  const page = {
    defaultBranch: "main",
    branches: ["release"],
    more: true,
    cursor: "cycle",
  };
  const list = vi
    .spyOn(api, "listBranches")
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      defaultBranch: "main",
      branches: ["release", topic],
      more: false,
    });
  await picker.open();
  expect(picker.error.value).toContain("repeated a page");
  expect(picker.names.value).toEqual([]);
  await picker.retry();
  expect(list.mock.calls.map(([, page]) => page)).toEqual([1, "cycle", 1]);
  expect(picker.error.value).toBe("");
  expect(picker.names.value).toEqual([topic, "release"]);
});

it("keeps PR and branch jobs running independently without displaying late results in the other pane", async () => {
  const { api, controller, getDetails, summarise, prefs } = launch();
  const { branches } = controller;
  const profile = useWorkspaceProfile();
  profile.settings.selectedBranches = { [repo]: [topic, "next"] };
  prefs.autoSummarise = false;
  await controller.open(pr);
  const pendingFile = deferred<FileReport>();
  summarise.mockReturnValueOnce(pendingFile.promise);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const fileJob = files.review("a.ts", {
    kind: "patch",
    path: "a.ts",
    status: "modified",
    patch: "+a",
    partial: false,
    fingerprint: "a",
  });
  const pendingComparison = deferred<BranchComparison>();
  const compare = vi
    .spyOn(api, "getBranchComparison")
    .mockReturnValueOnce(pendingComparison.promise)
    .mockResolvedValue(comparison("next"));
  const first = branches.open(topic);
  await branches.open("next");
  pendingComparison.resolve(comparison(topic));
  await first;
  expect(compare.mock.calls[0][2].aborted).toBe(true);
  expect(branches.comparison.value?.branch).toBe("next");
  const pendingReview = deferred<BranchReview>();
  const review = vi
    .spyOn(api, "reviewBranch")
    .mockReturnValueOnce(pendingReview.promise);
  const branchJob = branches.runReview();
  expect(review).toHaveBeenCalledWith(
    repo,
    "next",
    comparison("next").revision,
    expect.any(AbortSignal),
    prefs.reviewModel,
    prefs.reviewLength,
    undefined,
    expect.any(Function),
  );
  await controller.open(pr);
  expect(review.mock.calls[0][3].aborted).toBe(false);
  pendingReview.resolve({
    revision: comparison("next").revision,
    overview: report,
    files: [],
  });
  await branchJob;
  expect(branches.review.value).toBeUndefined();
  expect(branches.selected.value).toBeUndefined();
  expect(controller.fileReviews.value).toBe(files);
  expect(getDetails).toHaveBeenCalledTimes(1);
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  pendingFile.resolve({ ...report, findings: [] });
  await fileJob;
  expect(files.completed.get("a.ts")?.report.summary).toBe(report.summary);
});

it("keeps a branch job in its own repository and drops its report when the comparison changes", async () => {
  const {
    api,
    controller: { branches },
    mountRepository,
  } = launch();
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  settings.selectedBranches = { [repo]: [topic], [other]: [topic] };
  const second = mountRepository(other).branches;
  const firstComparison = comparison(topic);
  const compare = vi
    .spyOn(api, "getBranchComparison")
    .mockResolvedValue(firstComparison);
  const pending = deferred<BranchReview>();
  const run = vi
    .spyOn(api, "reviewBranch")
    .mockReturnValueOnce(pending.promise);
  await branches.open(topic);
  const job = branches.runReview();
  settings.selectedRepository = other;
  await second.open(topic);
  expect(run.mock.calls[0][3].aborted).toBe(false);
  pending.resolve({
    revision: firstComparison.revision,
    overview: report,
    files: [],
  });
  await job;
  expect(second.review.value).toBeUndefined();
  settings.selectedRepository = repo;
  expect(branches.review.value?.overview).toEqual(report);
  compare.mockResolvedValue({ ...firstComparison, revision: "c".repeat(64) });
  await branches.refresh();
  expect(branches.review.value).toBeUndefined();

  const cancelled = deferred<BranchReview>();
  run.mockReturnValueOnce(cancelled.promise);
  const retry = branches.runReview();
  branches.cancel();
  expect(run.mock.lastCall?.[3].aborted).toBe(true);
  cancelled.resolve({ revision: "c".repeat(64), overview: report, files: [] });
  await retry;
  expect(branches.review.value).toBeUndefined();
  expect(branches.notice.value).toMatch(/cancelled/);
});

it("requires a fresh comparison after the host detects a moved branch", async () => {
  const {
    api,
    controller: { branches },
  } = launch();
  useWorkspaceProfile().settings.selectedBranches = { [repo]: [topic] };
  const initial = comparison(topic);
  vi.spyOn(api, "getBranchComparison").mockResolvedValue(initial);
  const run = vi
    .spyOn(api, "reviewBranch")
    .mockResolvedValueOnce({
      revision: initial.revision,
      overview: report,
      files: [],
    })
    .mockRejectedValueOnce(
      new StaleFileDiffError("Branch moved. Refresh the comparison."),
    );
  await branches.open(topic);
  await branches.runReview();
  await branches.runReview();
  expect(branches.error.value).toContain("Refresh");
  expect(branches.review.value).toBeUndefined();
  await branches.runReview();
  expect(run).toHaveBeenCalledTimes(2);
});
