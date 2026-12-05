import type {
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
  currentDescriptionCheck,
  currentDescriptionStatus,
  descriptionProgressLabel,
} from "../../src/review/overview/pull-reviews";
import { data, deferred, launch, pr, report } from "./fixture";

it("shows the new description verdict while the overview for a pushed commit is still running", async () => {
  const { controller, getDetails, summarise } = launch();
  const old = {
    ...report,
    descriptionCheck: { key: "before", verdict: "Clear" as const },
  };
  const description = "Retries failed uploads.";
  getDetails
    .mockResolvedValueOnce({
      ...data("a"),
      headCommit: "a",
      description,
      descriptionKey: "before",
      cached: { files: [], pull: old },
    })
    .mockResolvedValue({
      ...data("b"),
      headCommit: "b",
      description,
      descriptionKey: "after",
      cached: {
        files: [],
        pull: { ...old, previous: true },
        outdatedHead: "a",
      },
    });
  const state = () => controller.pullReviews.value?.states.get(pr.number);
  const status = () =>
    currentDescriptionStatus(state(), controller.details.value?.descriptionKey);
  await controller.open(pr);
  expect(status()).toBe("Clear");

  const overview = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(overview.promise);
  await controller.pullQueue.value?.refresh(pr.number);
  await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
  const progress = summarise.mock.calls[0][7];
  expect.assert(progress);
  progress({ kind: "files-listed", revision: "b", total: 1 });
  expect(
    descriptionProgressLabel(
      state(),
      controller.details.value?.descriptionKey,
      "PR",
    ),
  ).toBe("Waiting for file reviews…");
  expect(status()).toBeUndefined();
  progress({ kind: "checking-description", revision: "b", key: "after" });
  expect(status()).toBe("Checking");
  const check = {
    key: "after",
    verdict: "Misleading" as const,
    explanation: { reason: "The new commit removes retries." },
  };
  progress({ kind: "synthesis", revision: "b", descriptionCheck: check });
  expect(state()?.phase).toBe("running");
  expect(status()).toBe("Misleading");
  expect(currentDescriptionCheck(state(), "after")?.explanation).toEqual(
    check.explanation,
  );
  expect(currentDescriptionCheck(state(), "before")).toBeUndefined();
  overview.resolve({
    ...report,
    revision: "b",
    headCommit: "b",
    descriptionCheck: check,
  });
  await vi.waitFor(() => expect(state()?.phase).toBeUndefined());
  expect(status()).toBe("Misleading");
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
    descriptionCheck: {
      key,
      verdict: "Clear" as const,
      explanation: {
        reason: "The new wording identifies the changed behaviour.",
      },
    },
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
  expect(currentDescriptionCheck(state(), key)).toBeUndefined();
  expect(state()?.report).toEqual(saved);
  expect(controller.commitReviews.value?.current.report).toEqual(report);
  finish.resolve({ ...checked, revision: "a", headCommit: head });
  await vi.waitFor(() =>
    expect(currentDescriptionStatus(state(), key)).toBe("Clear"),
  );
  expect(currentDescriptionCheck(state(), key)?.explanation).toEqual(
    checked.descriptionCheck.explanation,
  );
  expect(currentDescriptionCheck(state(), "different wording")).toBeUndefined();
  for (const pull of [
    checked,
    { ...saved, descriptionCheck: { key, verdict: "Clear" as const } },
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

it.each(["open", "refresh"] as const)(
  "checks only edited wording on %s and lets the user cancel and recheck",
  async (intent) => {
    const { controller, prefs, api, getDetails, summarise } = launch();
    const old = "a".repeat(64),
      key = "b".repeat(64);
    const saved = {
      ...report,
      coverage: {
        reviewed: 1,
        listed: 1,
        partialDiffs: 0,
        listTruncated: false,
      },
      descriptionCheck: { key: old, verdict: "Clear" as const },
    };
    const original = {
      ...data("a"),
      description: "Original",
      descriptionKey: old,
      cached: { files: [], pull: saved },
    };
    getDetails.mockResolvedValue({
      ...original,
      description: "Edited",
      descriptionKey: key,
    });
    if (intent === "refresh") {
      getDetails.mockResolvedValueOnce(original);
      await controller.open(pr);
      vi.mocked(api.getOpenPull).mockResolvedValue({
        ...pr,
        version: "edited",
      });
    }
    const pending = deferred<PullReviewResult>();
    summarise.mockReturnValueOnce(pending.promise);
    if (intent === "refresh")
      await controller.pullQueue.value?.refresh(pr.number);
    else await controller.open(pr);
    await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
    expect(summarise.mock.calls[0][6]).toMatchObject({
      resumeDescription: key,
      fresh: false,
    });
    const reviews = controller.pullReviews.value;
    expect.assert(reviews);
    const state = () => reviews.states.get(pr.number);
    expect(currentDescriptionStatus(state(), key)).toBe("Checking");
    controller.cancelReview(pr.number);
    expect(summarise.mock.calls[0][2].aborted).toBe(true);
    const checked = {
      ...saved,
      revision: "a",
      descriptionCheck: { key, verdict: "Misleading" as const },
    };
    pending.resolve(checked);
    await nextTick();
    expect(state()?.report).toEqual(saved);
    expect(currentDescriptionStatus(state(), key)).toBe("Not checked");
    prefs.autoSummarise = false;
    summarise.mockResolvedValue(checked);
    await reviews.review(pr.number, "manual", { descriptionKey: key });
    expect(summarise.mock.calls[1][6]).toMatchObject({
      resumeDescription: key,
      fresh: true,
    });
    expect(currentDescriptionStatus(state(), key)).toBe("Misleading");
  },
);

it("leaves edited wording unchecked on open and refresh when only description rechecks are off", async () => {
  const { controller, prefs, api, getDetails, summarise } = launch();
  prefs.autoReviewDescription = false;
  const saved = {
    ...report,
    coverage: {
      reviewed: 1,
      listed: 1,
      partialDiffs: 0,
      listTruncated: false,
    },
  };
  const edited = {
    ...data("a"),
    description: "Edited",
    descriptionKey: "b".repeat(64),
    cached: { files: [], pull: saved },
  };
  getDetails.mockResolvedValueOnce(edited);
  await controller.open(pr);
  const key = "c".repeat(64);
  getDetails.mockResolvedValue({
    ...edited,
    description: "Edited again",
    descriptionKey: key,
  });
  vi.mocked(api.getOpenPull).mockResolvedValue({
    ...pr,
    version: "second-edit",
  });
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.details.value?.descriptionKey).toBe(key);
  expect(summarise).not.toHaveBeenCalled();
  summarise.mockResolvedValue({
    ...saved,
    revision: "a",
    descriptionCheck: { key, verdict: "Clear" },
  });
  await controller.pullReviews.value?.review(pr.number, "manual", {
    descriptionKey: key,
  });
  expect(summarise).toHaveBeenCalledOnce();
  expect(
    currentDescriptionStatus(
      controller.pullReviews.value?.states.get(pr.number),
      key,
    ),
  ).toBe("Clear");
});

it("keeps a pending check on an unchanged refresh and replaces it once if the wording changes", async () => {
  const { controller, api, getDetails, summarise } = launch();
  const key = "a".repeat(64),
    next = "b".repeat(64);
  const saved = {
    ...report,
    coverage: {
      reviewed: 1,
      listed: 1,
      partialDiffs: 0,
      listTruncated: false,
    },
  };
  const original = {
    ...data("a"),
    description: "First",
    descriptionKey: key,
    cached: { files: [], pull: saved },
  };
  getDetails.mockResolvedValue(original);
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  await controller.open(pr);
  await controller.refreshDetails();
  expect(summarise.mock.calls).toHaveLength(1);
  const signal = summarise.mock.calls[0][2];
  expect(signal.aborted).toBe(false);
  const checked = {
    ...saved,
    revision: "a",
    descriptionCheck: { key: next, verdict: "Clear" as const },
  };
  getDetails.mockResolvedValue({
    ...original,
    description: "Next",
    descriptionKey: next,
  });
  summarise.mockResolvedValue(checked);
  vi.mocked(api.getOpenPull).mockResolvedValue({ ...pr, version: "next" });
  await controller.pullQueue.value?.refresh(pr.number);
  expect(signal.aborted).toBe(true);
  pending.resolve({
    ...saved,
    revision: "a",
    descriptionCheck: { key, verdict: "Misleading" },
  });
  await vi.waitFor(() =>
    expect(
      currentDescriptionStatus(
        controller.pullReviews.value?.states.get(pr.number),
        next,
      ),
    ).toBe("Clear"),
  );
  expect(
    summarise.mock.calls.map((call) => call[6]?.resumeDescription),
  ).toEqual([key, next]);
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
