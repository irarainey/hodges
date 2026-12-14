import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  openBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "../../src/branches/review";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { ReviewError } from "../../src/review/reports/errors";
import { fixtureScores } from "../fixtures/risk-scores";
import {
  branch,
  compare,
  credentials,
  data,
  engine,
  gate,
  grant,
  provider,
  request,
  signal,
} from "./fixture";

afterEach(() => vi.unstubAllGlobals());

async function setup(response = data()) {
  const { fetch } = provider(response);
  const { revision } = await compare();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const options = { ...request(revision), store: db.scope("signed-in") };
  const open = async () =>
    (await openBranchComparison(grant, credentials, branch, signal, options))
      .cached;
  return { options, open, fetch, model: engine() };
}

it.each(["file", "all"] as const)(
  "preserves the committed comparison when an admitted %s re-review is cancelled",
  async (scopeName) => {
    const { options, model, open } = await setup();
    await reviewBranch(model, options);
    const saved = await open();
    expect.assert(saved?.overview && saved.files.length);
    const started = gate(),
      release = gate();
    model.summariseFile.mockImplementationOnce(async (_, _patch, lifetime) => {
      started.release();
      await release.promise;
      lifetime.throwIfAborted();
      throw new Error("Expected cancellation");
    });
    const cancel = new AbortController();
    const run = { ...options, signal: cancel.signal };
    const pending =
      scopeName === "file"
        ? reviewBranchFile(model, { ...run, path: "draft.ts" })
        : reviewBranch(model, run);
    await started.promise;
    const during = await open();
    cancel.abort();
    release.release();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(during).toEqual(saved);
    expect(await open()).toEqual(saved);
  },
);

it("supersedes only older writers for the same file, regardless of completion order", async () => {
  const response = data();
  response.files.push({ ...response.files[0], filename: "other.ts" });
  const { options, model, open } = await setup(response);
  async function pause(path: string) {
    const started = gate(),
      release = gate();
    model.summariseFile.mockImplementationOnce(async () => {
      started.release();
      await release.promise;
      return {
        level: "ok",
        scores: fixtureScores(0),
        summary: "Earlier request.",
        findings: [],
      };
    });
    const pending = reviewBranchFile(model, { ...options, path });
    await started.promise;
    return { pending, release: release.release };
  }
  const first = await pause("draft.ts");
  const independent = await pause("other.ts");
  // Separate host controllers can still publish to the same persistent cache.
  const latest = await reviewBranchFile(model, {
    ...options,
    slots: request(options.revision).slots,
    path: "draft.ts",
  });
  independent.release();
  const other = await independent.pending;
  first.release();
  await expect(first.pending).rejects.toThrow("Another review changed");
  expect((await open())?.files).toEqual([latest, other]);
});

it("does not start an older same-file model call when its provider snapshot returns after a newer review", async () => {
  const { fetch, options, open, model } = await setup();
  const selected = { ...options, path: "draft.ts" };
  const started = gate(),
    release = gate();
  const read = fetch.getMockImplementation();
  expect.assert(read);
  fetch.mockImplementationOnce(async (...args) => {
    started.release();
    await release.promise;
    return read(...args);
  });
  const first = reviewBranchFile(model, selected);
  const rejected = expect(first).rejects.toThrow("Another review changed");
  await started.promise;
  const latest = await reviewBranchFile(model, selected);
  release.release();
  await rejected;
  expect(model.summariseFile).toHaveBeenCalledOnce();
  expect((await open())?.files).toEqual([latest]);
});

it("keeps the previous overview if a rewrite fails before publishing", async () => {
  const { options, model, open } = await setup();
  const { overview } = await reviewBranch(model, options);
  model.summarisePull.mockRejectedValueOnce(
    new ReviewError("Could not rewrite."),
  );
  await expect(
    reviewBranch(model, { ...options, overviewOnly: true }),
  ).rejects.toThrow("Could not rewrite.");
  expect((await open())?.overview).toEqual(overview);
});
