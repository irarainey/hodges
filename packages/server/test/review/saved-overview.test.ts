import { afterEach, expect, it, vi } from "vitest";
import {
  clearWording,
  fixture,
  gate,
  repo,
  report,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("returns comparison-bound sources in the review, saved overview preview and restored report", async () => {
  const f = fixture(1, 80);
  f.summarisePull.mockImplementationOnce(async (_, evidence) => {
    expect.assert(evidence.revision);
    return {
      ...report,
      sources: {
        revision: evidence.revision,
        sections: [{ paths: ["f0.ts"] }],
      },
    };
  });
  const review = await f.client.summarisePull(repo, 1, signal());
  expect.assert("sources" in review);
  expect(review.sources?.sections).toEqual([{ paths: ["f0.ts"] }]);
  const show = vi.fn();
  const details = await f.client.getPullDetails(
    repo,
    1,
    undefined,
    undefined,
    signal(),
    show,
  );
  expect(details.cached?.pull?.sources).toEqual(review.sources);
  expect(show.mock.lastCall?.[0].savedOverview?.sources).toEqual(
    review.sources,
  );
});

it("keeps the description verdict in every opening update when restoring a previous review profile", async () => {
  const f = fixture(1, 80, undefined, undefined, async () => clearWording);
  f.describe("Restart interrupted jobs.");
  await f.client.summarisePull(repo, 1, signal());
  const show = vi.fn();
  const details = await f.client.getPullDetails(
    repo,
    1,
    undefined,
    "long",
    signal(),
    show,
  );
  expect(details.cached?.pull).toMatchObject({
    previous: true,
    descriptionCheck: { key: details.descriptionKey, verdict: "Clear" },
  });
  expect(
    show.mock.calls.map(
      ([update]) => (update.tabBadges ?? update).descriptionStatus,
    ),
  ).toEqual(["Clear", "Clear"]);
});

it("reopens the rating pills from a completed review while live details are pending", async () => {
  const files = gate();
  let reopening = false;
  const f = fixture(
    2,
    80,
    undefined,
    async (url) => {
      if (reopening && url.pathname.endsWith("/files")) await files.promise;
    },
    async () => clearWording,
  );
  f.describe("Restart interrupted jobs.");
  await f.client.summarisePull(repo, 1, signal());
  reopening = true;
  const show = vi.fn();
  const opening = f.client.getPullDetails(
    repo,
    1,
    undefined,
    undefined,
    signal(),
    show,
  );
  try {
    await vi.waitFor(() =>
      expect(show.mock.lastCall?.[0].savedOverview?.coverage).toMatchObject({
        listed: 2,
        reviewed: 2,
        breakdown: { risk: { risky: 2 }, byKind: {} },
      }),
    );
    expect(show.mock.lastCall?.[0]).toMatchObject({
      fileReviewLevel: "risky",
      changedFiles: { count: 2, truncated: false },
      descriptionStatus: "Clear",
    });
    expect(show.mock.calls[0][0]).toEqual({
      tabBadges: {
        reviewLevel: "risky",
        fileReviewLevel: "risky",
        descriptionStatus: "Clear",
        changedFiles: { count: 2, truncated: false },
        commitCount: { count: 0, truncated: false },
      },
    });
  } finally {
    files.resolve();
  }
  const live = await opening;
  expect(live.cached?.files).toHaveLength(2);
  f.describe("Different wording without a push.");
  await f.client.getPullDetails(repo, 1, undefined, undefined, signal(), show);
  expect(show.mock.lastCall?.[0]).toMatchObject({
    fileReviewLevel: "risky",
    descriptionStatus: "Not checked",
  });
  f.push();
  await f.client.getPullDetails(repo, 1, undefined, undefined, signal(), show);
  expect(show.mock.lastCall?.[0].fileReviewLevel).toBeUndefined();
  expect(show.mock.lastCall?.[0].descriptionStatus).toBe("Not checked");
  expect(f.summarisePull).toHaveBeenCalledTimes(1);
});

it.each(["PR access", "Contents access", "Contents denied"] as const)(
  "opens the saved overview independently of slow file lists (%s)",
  async (permission) => {
    const files = gate(),
      access = gate();
    const f = fixture(1, 80, undefined, async (url) => {
      if (url.pathname.endsWith("/files")) await files.promise;
      if (url.pathname.includes("/git/commits/")) {
        await access.promise;
        if (permission === "Contents denied")
          return new Response(null, { status: 403 });
      }
    });
    const headCommit = "1".padStart(40, "0");
    const protectedReview = permission !== "PR access";
    const coverage = {
      listed: 2,
      reviewed: 1,
      contextualFiles: protectedReview ? 1 : 0,
      partialDiffs: 0,
      listTruncated: true,
      breakdown: {
        risk: { dangerous: 0, risky: 1, medium: 0, low: 0, ok: 0, unrated: 0 },
        byKind: { failure: 2 },
      },
    };
    f.reviews
      .beginPull(repo, 1, {
        title: "Fixture",
        description: "",
        headCommit,
        commits: { items: [], truncated: false },
        files: { items: [], truncated: false },
      })
      .savePull({
        ...report,
        chatId: "c".repeat(64),
        coverage,
      });
    const preview = vi.fn();
    const opening = f.client.getPullDetails(
      repo,
      1,
      undefined,
      undefined,
      signal(),
      preview,
    );
    const wording = { title: "Fixture", description: "" };
    try {
      if (protectedReview) {
        await vi.waitFor(() =>
          expect(f.reads.some((path) => path.includes("/git/commits/"))).toBe(
            true,
          ),
        );
        expect(f.reads.some((path) => path.endsWith("/files"))).toBe(false);
        expect(preview).not.toHaveBeenCalled();
      }
      access.resolve();
      if (permission !== "Contents denied")
        await vi.waitFor(() =>
          expect(preview).toHaveBeenLastCalledWith({
            ...wording,
            savedOverview: { ...report, coverage },
          }),
        );
    } finally {
      access.resolve();
      files.resolve();
    }
    const details = await opening;
    if (permission === "Contents denied") {
      expect(details.cached?.pull).toBeUndefined();
      expect(preview).toHaveBeenCalledExactlyOnceWith(wording);
    } else {
      expect(details.cached?.pull?.summary).toBe(report.summary);
    }
    expect(
      f.reads.filter((path) => path.includes("/git/commits/")),
    ).toHaveLength(protectedReview ? 1 : 0);
    expect(f.summarisePull).not.toHaveBeenCalled();
  },
);
