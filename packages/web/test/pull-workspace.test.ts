import type {
  CachedFileReport,
  PullReport,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import { createPinia, disposePinia } from "pinia";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { createApp, effectScope, nextTick } from "vue";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../src/api/http";
import { apiKey } from "../src/api/injection";
import { usePullWorkspace } from "../src/review/pull-workspace";
import { usePreferences } from "../src/stores/preferences";
import { useSession } from "../src/stores/session";
import { useWorkspace } from "../src/stores/workspace";

const repo = "https://github.com/example/first";
const pr: PullSummary = {
  number: 7,
  title: "Change",
  author: "Reviewer",
  source: "topic",
  target: "main",
  headCommit: "a",
};
const report: PullReport = {
  level: "low",
  scores: fixtureScores(1),
  rationale: "Text only.",
  summary: "Updated text.",
};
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
  vi.stubGlobal("localStorage", { getItem: () => null });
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
  const controller = scope.run(() => app.runWithContext(usePullWorkspace));
  assert.isDefined(controller);
  return { controller, prefs, session, getDetails, summarise };
}

it("refreshes changed metadata without reviewing, but reviews on an explicit reopen with auto enabled", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  expect(controller.details.value?.revision).toBe("a");
  expect(summarise).not.toHaveBeenCalled();

  // Enabling auto on the open PR starts a review which the changed head invalidates.
  const stale = deferred<PullReport>();
  summarise.mockReturnValueOnce(stale.promise);
  prefs.autoSummarise = true;
  await nextTick();
  expect(summarise).toHaveBeenCalledOnce();
  getDetails.mockResolvedValue(data("b"));
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.selected.value?.headCommit).toBe("b");
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise.mock.calls[0][2].aborted).toBe(true);
  stale.resolve(report);
  await nextTick();
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.report,
  ).toBeUndefined();
  expect(summarise).toHaveBeenCalledTimes(1);

  await controller.open({ ...pr, headCommit: "b" });
  expect(summarise).toHaveBeenCalledTimes(2);
  expect(summarise.mock.calls[1][6]?.snapshot).toBe("snapshot-b");
});

it("does not let late open details replace a refreshed revision or trigger a model call", async () => {
  const { controller, getDetails, summarise } = launch();
  const old = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(old.promise).mockResolvedValue(data("b"));
  const opening = controller.open(pr);
  await nextTick();
  await controller.pullQueue.value?.refresh(pr.number);
  old.resolve(data("a"));
  await opening;
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise).not.toHaveBeenCalled();
});

it("keeps cached ratings but removes annotations only for the revision being re-reviewed", async () => {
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
  getDetails.mockResolvedValue({ ...data("a"), cached: { files: [cached] } });
  await controller.open(pr);
  const host = deferred<PullReport>();
  summarise.mockReturnValueOnce(host.promise);
  const reviews = controller.pullReviews.value;
  const reviewing = reviews?.review(pr.number);
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  const row = () => controller.fileReviews.value?.completed.get(cached.path);
  progress({ kind: "file-start", revision: "older", path: cached.path });
  expect(row()).toEqual(cached);
  progress({ kind: "file-start", revision: "a", path: cached.path });
  reviews?.cancel(pr.number);
  host.resolve(report);
  await reviewing;
  expect(row()?.report).toEqual({ ...cached.report, findings: [] });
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

it("keeps commit assessments manual, tied to the selected SHA, and separate from automatic PR reviews", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  const commit = "d".repeat(40);
  getDetails.mockResolvedValue({
    ...data("tip"),
    commits: {
      items: [{ id: commit, message: "One change" }],
      truncated: false,
    },
  });
  prefs.autoSummarise = true;
  await controller.open(pr);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  const reviews = controller.commitReviews.value;
  assert.isDefined(reviews);
  expect(reviews.states.size).toBe(0);
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
  const result = { ...report, summary: "Commit only", revision: commit };
  summarise.mockResolvedValueOnce(result);
  await reviews.review(commit);
  expect(summarise.mock.lastCall?.[3]).toEqual({ commit });
  expect(reviews.states.get(commit)?.report).toEqual(result);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
  const late = deferred<typeof result>();
  summarise.mockReturnValueOnce(late.promise);
  const running = reviews.review(commit);
  await reviews.review(commit);
  expect(summarise).toHaveBeenCalledTimes(3);
  controller.close();
  expect(summarise.mock.lastCall?.[2].aborted).toBe(true);
  late.resolve({ ...result, summary: "Stale" });
  await running;
  expect(reviews.states.get(commit)?.report).toEqual(result);
});

it("reloads the selection for a model change but drops pending details when switching repository", async () => {
  const { controller, prefs, session, getDetails, summarise } = launch();
  const active = deferred<PullReport>();
  summarise.mockReturnValueOnce(active.promise);
  await controller.open(pr);
  const late = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(late.promise);
  prefs.reviewModel = "another-model";
  await nextTick();
  expect(getDetails).toHaveBeenLastCalledWith(
    repo,
    pr.number,
    "another-model",
    "medium",
  );
  expect(controller.selected.value?.number).toBe(pr.number);
  expect(summarise.mock.calls[0][2].aborted).toBe(true);

  controller.repository.value = "https://github.com/example/second";
  late.resolve(data("old-repo"));
  active.resolve({ ...report, model: "stale" });
  await nextTick();
  expect(controller.selected.value).toBeUndefined();
  expect(controller.details.value).toBeUndefined();
  expect(session.reviewModel).toBeUndefined();
  expect(summarise).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "invalidates the cached PR report after a file review (automatic reviews: %s)",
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
    expect(
      controller.pullReviews.value?.states.get(pr.number)?.report,
    ).toBeUndefined();
    expect(summarise.mock.calls.map((call) => call[3]?.path)).toEqual(
      enabled ? ["a.ts", undefined] : ["a.ts"],
    );
    replacement.resolve(report);
  },
);
