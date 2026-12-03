import { queueReview } from "@workspace/core/repositories";
import { expect, it, onTestFinished } from "vitest";
import { captureActivity } from "../../../../core/test/fixtures/capture-activity";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { webActivity } from "../../../src/api/activity";
import { checkPullPage } from "../../../src/api/review-payload";
import { queueAssessment } from "../../../src/review/queue/queue-assessments";
import { pr, setup } from "./fixture";

it("preserves partial file counts but rejects malformed counts on a PR card", () => {
  const item = pr(1);
  const page = {
    items: [{ ...item, changedFiles: { count: 117, truncated: true } }],
    more: false,
  };
  expect(checkPullPage(page)).toEqual(page);
  expect(() =>
    checkPullPage({
      items: [{ ...item, changedFiles: { count: -1, truncated: false } }],
      more: false,
    }),
  ).toThrow("Invalid PR file count");
});

it("projects the overview and description onto a PR card without exposing review text", () => {
  const report = {
    level: "dangerous" as const,
    scores: fixtureScores(4),
    summary: "Private overview.",
    descriptionCheck: { key: "private-key", verdict: "Incorrect" as const },
  };
  const projection = queueReview(report);
  expect(JSON.stringify(projection)).not.toMatch(/private/i);
  const risky = { ...pr(1), ...projection };
  expect(queueAssessment(risky)).toMatchObject({
    level: "dangerous",
    description: "Incorrect",
  });
  const saved = {
    ...report,
    previous: true as const,
    reviewedHead: "a".repeat(40),
  };
  for (const head of [saved.reviewedHead.toUpperCase(), undefined]) {
    const sameOrUnknown = queueReview(saved, head);
    expect(sameOrUnknown.descriptionStatus).toBe("Not checked");
    expect(
      queueAssessment({ ...pr(1), ...sameOrUnknown }).outdatedHead,
    ).toBeUndefined();
  }
  const pushed = queueReview(saved, "b".repeat(40));
  expect(pushed.outdatedHead).toBe(saved.reviewedHead);
  expect(pushed.descriptionStatus).toBe("Out of date");
  expect(
    queueReview({
      ...report,
      descriptionCheck: { key: "k", verdict: null, timedOut: true },
    }).descriptionStatus,
  ).toBe("Timed out");
  expect(() =>
    checkPullPage({
      items: [
        { ...risky, ...JSON.parse('{"descriptionStatus":"unexpected"}') },
      ],
      more: false,
    }),
  ).toThrow("Invalid PR description check");
});

it("replaces a queued verdict with live PR progress and checks it against the selected description", () => {
  const item = {
    ...pr(1),
    reviewLevel: "risky" as const,
    descriptionStatus: "Misleading" as const,
  };
  expect(
    queueAssessment(item, { run: Symbol(), phase: "files" }),
  ).toMatchObject({ level: undefined, description: undefined });
  const report = {
    level: "low" as const,
    scores: fixtureScores(1),
    summary: "Saved overview.",
  };
  const details = { description: "Current text", descriptionKey: "now" };
  expect(
    queueAssessment(
      item,
      { report, phase: "description", checkingDescriptionKey: "now" },
      details,
    ),
  ).toMatchObject({ level: "low", description: "Checking" });
  const stale = {
    ...report,
    descriptionCheck: { key: "then", verdict: "Incorrect" as const },
  };
  const row = queueAssessment(item, { report: stale }, details);
  expect(row.description).toBe("Not checked");
  expect(row.outdatedHead).toBeUndefined();
  expect(row.previous).toBe(false); // Only the description changed.
});

it("keeps a stale review marked while a list-started replacement has no result", () => {
  const item = {
    ...pr(1, "b".repeat(40)),
    reviewLevel: "low",
    descriptionStatus: "Out of date",
    outdatedHead: "a".repeat(40),
  } as const;
  const run = Symbol();
  expect(queueAssessment(item, { run, phase: "files" })).toMatchObject({
    previous: true,
    level: undefined,
  });
  expect(
    queueAssessment(item, { run, error: "Could not finish" }).previous,
  ).toBe(true);
  const report = {
    level: "ok",
    scores: fixtureScores(0),
    summary: "New review",
  } as const;
  expect(
    queueAssessment(item, { run, phase: "description", report }),
  ).toMatchObject({
    previous: false,
    level: "ok",
  });
});

it("filters across loaded pages, combining field types and allowing alternatives within a field", async () => {
  const { api, queue, changed } = setup();
  onTestFinished(queue.dispose);
  const records = captureActivity(webActivity);
  const author = "private-author";
  const title = "Private-roadmap update";
  const first = { ...pr(970316), author, title, draft: true as const };
  const other = { ...pr(970317), title, draft: true as const };
  const ready = { ...pr(970318), author, title };
  api.listPullRequests
    .mockResolvedValueOnce({ items: [first, other], more: true })
    .mockResolvedValueOnce({ items: [ready], more: false });
  await queue.refresh();

  queue.setTags([
    { field: "title", value: "private-ROADMAP" },
    { field: "author", value: author },
  ]);
  expect(queue.filteredItems.value).toEqual([first, ready]);
  queue.setTags([...queue.tags.value, { field: "state", value: "Not draft" }]);
  expect(queue.filteredItems.value).toEqual([ready]);
  queue.setTags([
    { field: "number", value: ready.number },
    { field: "number", value: first.number },
    { field: "state", value: "Draft" },
  ]);
  expect(queue.filteredItems.value).toEqual([first]);
  api.getOpenPull.mockResolvedValue({ ...first, draft: undefined });
  await queue.refresh(first.number);
  expect(queue.filteredItems.value).toEqual([]);
  queue.setTags([]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([
    first.number,
    other.number,
    ready.number,
  ]);
  expect(changed).not.toHaveBeenCalled();
  expect(api.listPullRequests).toHaveBeenCalledTimes(2);
  const logs = JSON.stringify(records);
  expect(logs).toContain("filterPullQueue");
  expect(logs).not.toMatch(/private-|97031/i);
});

it("combines overview risk levels and distinguishes unreviewed, partially reviewed and unrated PRs", async () => {
  const { queue, api } = setup();
  onTestFinished(queue.dispose);
  api.listPullRequests.mockResolvedValueOnce({
    items: [
      pr(1),
      { ...pr(2), partiallyReviewed: true },
      { ...pr(3), reviewLevel: "unrated" },
      { ...pr(4), reviewLevel: "risky" },
      { ...pr(5), reviewLevel: "dangerous" },
    ],
    more: false,
  });
  await queue.refresh();
  await queue.setTags([
    { field: "risk", value: "Risky" },
    { field: "risk", value: "Dangerous" },
  ]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([4, 5]);
  await queue.setTags([{ field: "risk", value: "Not reviewed" }]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([1]);
});

it.each(["manual", "poll"])(
  "keeps all active filters across a %s list refresh, even through zero matches",
  async (mode) => {
    const { api, queue } = setup();
    onTestFinished(queue.dispose);
    const poll = mode === "poll" ? new AbortController().signal : undefined;
    const approved = { ...pr(1), approvedByMe: true };
    api.listPullRequests.mockResolvedValueOnce({
      items: [approved],
      more: false,
    });
    await queue.refresh();
    queue.setTags([
      { field: "author", value: approved.author },
      { field: "approval", value: "Approved" },
    ]);
    const filters = [...queue.tags.value];
    api.listPullRequests.mockResolvedValueOnce({ items: [pr(1)], more: false });
    await queue.refresh(undefined, poll);
    expect(queue.tags.value).toEqual(filters);
    expect(queue.filteredItems.value).toEqual([]);
    const newMatch = { ...approved, number: 2 };
    api.listPullRequests
      .mockResolvedValueOnce({
        items: [pr(1), { ...approved, number: 3, author: "Another author" }],
        more: true,
      })
      .mockResolvedValueOnce({ items: [newMatch], more: false });
    await queue.refresh(undefined, poll);
    expect(queue.tags.value).toEqual(filters);
    expect(queue.filteredItems.value).toEqual([newMatch]);
  },
);

it("hides only my confirmed approvals and leaves unverified PRs visible", async () => {
  const { api, queue, changed } = setup();
  onTestFinished(queue.dispose);
  const approved = { ...pr(1), approvedByMe: true };
  const other = { ...pr(2), approvedByMe: false };
  const unknown = pr(3);
  api.listPullRequests.mockResolvedValue({
    items: [approved, other, unknown],
    more: false,
  });
  await queue.refresh();
  queue.setTags([{ field: "approval", value: "Unapproved" }]);
  expect(queue.filteredItems.value).toEqual([other, unknown]);
  queue.setTags([{ field: "approval", value: "Approved" }]);
  expect(queue.filteredItems.value).toEqual([approved]);
  api.getOpenPull.mockResolvedValueOnce({ ...approved, approvedByMe: false });
  await queue.refresh(1);
  queue.applyFeedback(approved, { approvedByMe: true });
  expect(queue.filteredItems.value).toEqual([]);
  expect(changed).not.toHaveBeenCalled();
});
