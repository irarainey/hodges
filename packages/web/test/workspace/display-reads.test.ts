import type { ReviewedPullDetails } from "@workspace/core/contracts";
import { RepositoryAccessError } from "@workspace/core/repositories";
import { expect, it, vi } from "vitest";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { data, deferred, launch, pr, repo, report } from "./fixture";

it("reopens with the last displayed tab badges before the provider responds and drops them on a changed comparison", async () => {
  const row = { ...pr, version: "listed", headCommit: "a".repeat(40) };
  const { controller, prefs, getDetails } = launch(async () => ({
    items: [row],
    more: false,
  }));
  prefs.autoSummarise = false;
  const saved = {
    ...data("comparison"),
    version: row.version,
    headCommit: row.headCommit,
    description: "Current wording",
    descriptionKey: "key",
    cached: {
      files: [
        { path: "a.ts", fingerprint: "f", report: { ...report, findings: [] } },
      ],
      pull: {
        ...report,
        descriptionCheck: { key: "key", verdict: "Clear" as const },
      },
      commits: [{ id: row.headCommit, report }],
    },
  };
  getDetails.mockResolvedValueOnce(saved);
  await controller.open(row);
  controller.close();
  const next = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(next.promise);
  const opening = controller.open(row);
  expect(controller.openingBadges.value).toMatchObject({
    reviewLevel: "low",
    commitReviewLevel: "low",
    commitCount: { count: 0, truncated: false },
    changedFiles: { count: 1, truncated: false },
    fileReviewLevel: "low",
    descriptionStatus: "Clear",
  });
  expect(controller.details.value).toBeUndefined();
  getDetails.mock.lastCall?.[5]?.({
    title: row.title,
    description: "New head",
    changedFiles: { count: 2, truncated: false },
  });
  expect(controller.openingBadges.value?.changedFiles?.count).toBe(2);
  expect(controller.openingBadges.value?.fileReviewLevel).toBeUndefined();
  expect(controller.openingBadges.value?.descriptionStatus).toBeUndefined();
  next.resolve(data("new comparison"));
  await opening;
  expect(controller.openingBadges.value).toBeUndefined();
});

it("displays the list rating immediately and replaces it with the host's badges before wording or details", async () => {
  const { controller, getDetails } = launch();
  const pending = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(pending.promise);
  const opening = controller.open({ ...pr, number: 8, reviewLevel: "risky" });
  expect(controller.openingBadges.value?.reviewLevel).toBe("risky");
  const show = getDetails.mock.lastCall?.[5];
  const badges = {
    reviewLevel: "low" as const,
    commitReviewLevel: "risky" as const,
    commitCount: { count: 3, truncated: false },
  };
  show?.({ tabBadges: badges });
  expect(controller.openingBadges.value).toEqual(badges);
  expect(controller.description.value).toBeUndefined();
  show?.({ title: "Live title", description: "Live wording" });
  expect(controller.openingBadges.value).toEqual(badges);
  expect(controller.details.value).toBeUndefined();
  pending.resolve(data("current"));
  await opening;
  expect(controller.openingBadges.value).toBeUndefined();
});
it("shows live wording before review data and ignores both stages of a superseded read", async () => {
  const { controller, getDetails, summarise } = launch();
  const first = deferred<ReviewedPullDetails>();
  const second = deferred<ReviewedPullDetails>();
  getDetails
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const opening = controller.open(pr);
  const [, , , , signal, show] = getDetails.mock.calls[0];
  const wording = {
    title: "Live title",
    description: "Live description",
    savedOverview: report,
  };
  show?.(wording);
  expect(controller.description.value).toEqual(wording);
  expect(controller.details.value).toBeUndefined();
  expect(summarise).not.toHaveBeenCalled();

  const other = controller.open({ ...pr, number: 8 });
  expect(signal?.aborted).toBe(true);
  show?.(wording);
  first.resolve(data("obsolete"));
  await opening;
  expect(controller.description.value).toBeUndefined();
  expect(controller.details.value).toBeUndefined();
  second.resolve({ ...data("current"), cached: { files: [], pull: report } });
  await other;
  expect(controller.details.value?.revision).toBe("current");
  expect(controller.detailError.value).toBe("");
  expect(summarise).not.toHaveBeenCalled();
});

it("clears preview text when the remaining read reports lost access and retries from the provider", async () => {
  const { controller, getDetails, prefs } = launch();
  prefs.autoSummarise = false;
  getDetails.mockImplementationOnce(
    async (_url, _pr, _model, _length, _signal, show) => {
      show?.({
        title: "Private title",
        description: "Private wording",
        savedOverview: report,
      });
      throw new RepositoryAccessError("Reconnect this repository.");
    },
  );
  await controller.open(pr);
  expect(controller.description.value).toBeUndefined();
  expect(controller.detailError.value).toBe("Reconnect this repository.");
  expect(controller.openingBadges.value).toBeUndefined();
  await controller.retryDetails();
  expect(controller.description.value?.title).toBe(pr.title);
  expect(controller.detailError.value).toBe("");
});

it("pauses an unfinished display read in a hidden repository and resumes it without cancelling its review", async () => {
  const { controller, getDetails, summarise } = launch();
  const settings = useWorkspaceProfile().settings;
  const other = "https://github.com/example/second";
  settings.repositories = [repo, other];
  const first = deferred<ReviewedPullDetails>();
  const review = deferred<typeof report>();
  summarise.mockReturnValueOnce(review.promise);
  getDetails.mockReturnValueOnce(first.promise);
  const opening = controller.open(pr);
  const running = controller.pullReviews.value?.review(pr.number);
  const displaySignal = getDetails.mock.calls[0][4];
  const reviewSignal = summarise.mock.calls[0][2];
  settings.selectedRepository = other;
  expect(displaySignal?.aborted).toBe(true);
  expect(reviewSignal.aborted).toBe(false);
  first.resolve(data("obsolete"));
  await opening;
  expect(controller.details.value).toBeUndefined();
  settings.selectedRepository = repo;
  await vi.waitFor(() => expect(controller.details.value?.revision).toBe("a"));
  expect(getDetails.mock.calls[1][4]?.aborted).toBe(false);
  expect(reviewSignal.aborted).toBe(false);
  review.resolve(report);
  await running;
});
