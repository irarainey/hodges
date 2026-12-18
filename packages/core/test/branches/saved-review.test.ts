import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  generatePullDraft,
  openBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "../../src/branches/review";
import { digest, profileKey } from "../../src/cache/profile";
import { ReviewCache } from "../../src/cache/review-cache";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { StaleFileDiffError } from "../../src/repository/errors";
import { ReviewError } from "../../src/review/reports/errors";
import { fixtureScores } from "../fixtures/risk-scores";
import {
  ancestor,
  branch,
  compare,
  credentials,
  data,
  engine,
  gate,
  grant,
  head,
  provider,
  request,
  signal,
} from "./fixture";

afterEach(() => vi.unstubAllGlobals());

function scope() {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  return db.scope("signed-in");
}

it("requires a matching saved overview and discards the draft if a branch moves during inference", async () => {
  const { refs } = provider();
  const { revision } = await compare();
  const options = { ...request(revision), store: scope() };
  const draftPull = vi.fn(async () => {
    refs.head = ancestor;
    return {
      title: "Keep drafts",
      bullets: ["Restore edits after a failed save."],
    };
  });
  const draft = () => generatePullDraft({ draftPull }, options);
  await expect(draft()).rejects.toBeInstanceOf(StaleFileDiffError);
  const { overview } = await reviewBranch(engine(), options);
  await expect(
    generatePullDraft({ draftPull }, { ...options, revision: "0".repeat(64) }),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(draftPull).not.toHaveBeenCalled();
  await expect(draft()).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(draftPull).toHaveBeenCalledWith(
    credentials,
    overview.summary,
    expect.any(AbortSignal),
    undefined,
  );
});

it("validates the display profile without a store before reading the provider", async () => {
  const { fetch } = provider();
  await expect(
    openBranchComparison(grant, credentials, branch, signal, { model: {} }),
  ).rejects.toThrow("model selection");
  await expect(
    openBranchComparison(grant, credentials, branch, signal, { length: false }),
  ).rejects.toThrow("short, medium or long");
  expect(fetch).not.toHaveBeenCalled();
});

it("reopens a saved v1 comparison without rerunning the model and supersedes its overview after a file write", async () => {
  provider();
  const { revision, files, commits } = await compare();
  const store = scope();
  const file = {
    path: "draft.ts",
    fingerprint: files.items[0].fingerprint,
    report: {
      summary: "Previous file review.",
      reviewedHead: head,
      scores: fixtureScores(0),
      level: "ok",
      findings: [],
    },
  };
  const overview = {
    summary: "Previous overview.",
    scores: fixtureScores(0),
    level: "ok",
  };
  const key = digest([
    revision,
    branch,
    files.truncated,
    files.items.map((f) => [
      f.path,
      f.status,
      f.previousPath,
      f.partial,
      f.fingerprint,
    ]),
    commits,
    credentials.mode,
    profileKey(),
  ]);
  store.set(grant.url, "branch-assessment-v1", key, {
    generation: "old",
    writer: "old",
    files: [file],
    overview,
  });
  const options = { ...request(revision), store };
  const open = async () =>
    (await openBranchComparison(grant, credentials, branch, signal, options))
      .cached;
  expect(await open()).toEqual({ files: [file], overview });
  const replacement = await reviewBranchFile(engine(), {
    ...options,
    path: file.path,
  });
  expect(await open()).toEqual({ files: [replacement] });
});

it("reopens a verified overview, invalidates it on individual review and rewrites from host-owned files without reassessing them", async () => {
  provider();
  const { revision, files } = await compare();
  const store = scope();
  const model = engine();
  const options = {
    ...request(revision),
    store,
    model: "lead",
    length: "short",
    guidance: {
      general: "explain the tests",
      repository: "private team rubric",
    },
  };
  const open = () =>
    openBranchComparison(grant, credentials, branch, signal, options);
  const initial = await reviewBranch(model, options);
  expect(model.summariseFile.mock.lastCall?.at(-1)).toEqual(options.guidance);
  expect(model.summarisePull.mock.lastCall?.at(-1)).toEqual(options.guidance);
  expect((await open()).cached).toEqual({
    overview: initial.overview,
    files: [{ ...initial.files[0], fingerprint: files.items[0].fingerprint }],
  });
  model.summariseFile.mockResolvedValueOnce({
    summary: "Another explanation.",
    level: "ok",
    scores: fixtureScores(0),
    findings: [],
  });
  const file = await reviewBranchFile(model, { ...options, path: "draft.ts" });
  expect(file).toMatchObject({
    path: "draft.ts",
    fingerprint: files.items[0].fingerprint,
    report: { summary: "Another explanation.", reviewedHead: head },
  });
  expect((await open()).cached).toEqual({ files: [file] });
  expect(model.summarisePull).toHaveBeenCalledTimes(1);
  const progress = vi.fn();
  const rewritten = await reviewBranch(model, {
    ...options,
    overviewOnly: true,
    progress,
  });
  expect(model.summariseFile).toHaveBeenCalledTimes(2);
  expect(rewritten.files).toEqual([{ path: file.path, report: file.report }]);
  expect(rewritten.overview.coverage).toMatchObject({
    reusedFiles: 1,
    excludedFiles: 1,
    listed: 2,
    reviewed: 1,
  });
  expect(progress.mock.calls.map(([event]) => event.kind)).toEqual([
    "synthesis",
    "synthesis",
    "model-calls",
    "model-calls",
  ]);
  expect((await open()).cached).toEqual({
    files: [file],
    overview: rewritten.overview,
  });
  model.summarisePull.mockRejectedValueOnce(
    new ReviewError("The overview failed."),
  );
  await expect(reviewBranch(model, options)).rejects.toThrow(
    "The overview failed.",
  );
  expect((await open()).cached).toMatchObject({
    files: [{ report: { summary: initial.files[0].report.summary } }],
  });
  expect((await open()).cached?.overview).toBeUndefined();
});

it("does not restore a review from a PR, another branch, profile, host scope, changed patch or changed tip", async () => {
  const response = data();
  const { refs } = provider(response);
  const comparison = await compare();
  const { revision } = comparison;
  const store = scope();
  const options = { ...request(revision), store };
  const model = engine();
  const cache = new ReviewCache(store);
  const pr = { ...comparison, title: "", description: "", headCommit: head };
  const prFile = {
    path: "draft.ts",
    fingerprint: comparison.files.items[0].fingerprint ?? "",
    report: {
      reviewedHead: head,
      summary: "PR report.",
      scores: fixtureScores(0),
      level: "ok" as const,
      findings: [],
    },
  };
  cache.beginPull(grant.url, 1, pr).saveFile(prFile);
  const open = (
    settings: Parameters<typeof openBranchComparison>[4],
    name = branch,
  ) => openBranchComparison(grant, credentials, name, signal, settings);
  expect((await open(options)).cached).toBeUndefined();
  await expect(
    reviewBranch(model, { ...options, overviewOnly: true }),
  ).rejects.toThrow("current file reviews");
  expect(model.summarisePull).not.toHaveBeenCalled();
  await reviewBranch(model, options);
  expect(cache.restore(grant.url, 1, pr).cached?.files).toEqual([prFile]);
  expect((await open(options, "same-head")).cached).toBeUndefined();
  for (const mismatch of [
    { store: scope() },
    { length: "short" },
    { model: "different" },
    { guidance: { repository: "Different." } },
  ]) {
    const changed = { ...options, ...mismatch };
    expect((await open(changed)).cached).toBeUndefined();
    await expect(
      reviewBranch(model, { ...changed, overviewOnly: true }),
    ).rejects.toThrow("current file reviews");
  }
  const oldPatch = response.files[0].patch;
  response.files[0].patch = "@@ -1 +1 @@\n-old\n+different";
  expect((await open(options)).cached).toBeUndefined();
  await expect(
    reviewBranch(model, { ...options, overviewOnly: true }),
  ).rejects.toThrow("current file reviews");
  response.files[0].patch = oldPatch;
  refs.head = response.commits[0].sha = ancestor;
  const changed = await open(options);
  expect(changed.revision).not.toBe(revision);
  expect(changed.cached).toBeUndefined();
  await expect(
    reviewBranch(model, { ...options, overviewOnly: true }),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(model.summariseFile).toHaveBeenCalledTimes(1);
  expect(model.summarisePull).toHaveBeenCalledTimes(1);
});

it("does not assess excluded, absent or incomplete selections, and refuses to publish a single-file review after the base moves", async () => {
  const response = data();
  response.files.push({ ...response.files[0], filename: "other.ts" });
  const { refs } = provider(response);
  const { revision } = await compare();
  const options = { ...request(revision), store: scope() };
  const model = engine();
  for (const path of ["screen.png", "missing.ts", "huge.ts", {}])
    await expect(
      reviewBranchFile(model, { ...options, path }),
    ).rejects.toThrow();
  expect(model.summariseFile).not.toHaveBeenCalled();
  model.summariseFile.mockImplementationOnce(async (_credentials, file) => {
    expect(file.path).toBe("other.ts");
    refs.base = response.base_commit.sha = ancestor;
    return {
      summary: "The draft survives.",
      level: "ok",
      scores: fixtureScores(0),
      findings: [],
    };
  });

  await expect(
    reviewBranchFile(model, { ...options, path: "other.ts" }),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(model.summarisePull).not.toHaveBeenCalled();
  expect(model.summariseFile).toHaveBeenCalledTimes(1);
  expect(
    (await openBranchComparison(grant, credentials, branch, signal, options))
      .cached,
  ).toBeUndefined();
});

it("withholds the saved overview if provider evidence changes even when every saved file still matches", async () => {
  const response = data();
  provider(response);
  const options = { ...request((await compare()).revision), store: scope() };
  await reviewBranch(engine(), options);
  // The provider now supplies a complete patch for a previously unavailable file on these very same tips.
  response.files[1].additions = 1;
  const { cached } = await openBranchComparison(
    grant,
    credentials,
    branch,
    signal,
    options,
  );
  expect(cached?.files.map((file) => file.path)).toEqual(["draft.ts"]);
  expect(cached?.overview).toBeUndefined();
  await expect(
    reviewBranch(engine(), { ...options, overviewOnly: true }),
  ).rejects.toThrow("current file reviews");
});

it("cannot republish an in-flight overview after another file review has replaced its evidence", async () => {
  provider();
  const { revision } = await compare();
  const options = { ...request(revision), store: scope() };
  const model = engine();
  await reviewBranch(model, options);
  const started = gate(),
    resume = gate();
  model.summarisePull.mockImplementationOnce(async () => {
    started.release();
    await resume.promise;
    return {
      summary: "Older overview.",
      level: "ok",
      scores: fixtureScores(0),
    };
  });
  const rewriting = reviewBranch(model, { ...options, overviewOnly: true });
  await started.promise;
  const file = await reviewBranchFile(model, { ...options, path: "draft.ts" });
  resume.release();
  await expect(rewriting).rejects.toThrow("Another review changed");
  expect(
    (await openBranchComparison(grant, credentials, branch, signal, options))
      .cached,
  ).toEqual({ files: [file] });
});
