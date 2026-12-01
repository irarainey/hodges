import type {
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { currentDescriptionStatus } from "../../src/review/overview/pull-reviews";
import { data, deferred, launch, pr, report } from "./fixture";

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
