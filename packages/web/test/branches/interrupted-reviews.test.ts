import type {
  BranchComparison,
  BranchReview,
  CachedFileReport,
  PullReviewResult,
} from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { branchFileReviews } from "../../src/branches/branch-file-list";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { deferred, launch, pr, repo, report } from "../workspace/fixture";

const head = "c".repeat(40);
const revision = "a".repeat(64);
const files: CachedFileReport[] = ["a.ts", "b.ts"].map((path) => ({
  path,
  fingerprint: path,
  report: { ...report, reviewedHead: head, findings: [] },
}));
const data: BranchComparison = {
  branch: "topic",
  defaultBranch: "main",
  head,
  base: head,
  mergeBase: head,
  revision,
  files: {
    truncated: false,
    items: files.map(({ path, fingerprint }) => ({
      path,
      fingerprint,
      status: "added",
      partial: false,
      patch: "+a",
    })),
  },
  commits: { truncated: false, items: [] },
};

async function setup(cached?: BranchComparison["cached"]) {
  const { api, controller, prefs, summarise } = launch();
  const { branches } = controller;
  prefs.autoSummarise = false;
  vi.spyOn(api, "getBranchHead").mockResolvedValue({ head, mayRestore: false });
  useWorkspaceProfile().settings.selectedBranches = { [repo]: [data.branch] };
  const compare = vi
    .spyOn(api, "getBranchComparison")
    .mockResolvedValue({ ...data, cached });
  const run = vi.spyOn(api, "reviewBranch");
  const oneFile = vi.spyOn(api, "reviewBranchFile");
  await branches.open(data.branch);
  return { controller, branches, prefs, compare, run, oneFile, summarise };
}

it.each(["whole", "file"] as const)(
  "keeps committed ratings when a queued %s review is cancelled before admission",
  async (scope) => {
    const { controller, branches, prefs, compare, run, oneFile, summarise } =
      await setup({ files, overview: report });
    prefs.concurrentReviews = 1;
    const other = deferred<PullReviewResult>();
    summarise.mockReturnValueOnce(other.promise);
    const busy = controller.pullReviews.value?.review(pr.number);
    try {
      const queued =
        scope === "whole"
          ? branches.runReview()
          : branches.runFile(files[0].path);
      expect(branches.card(data.branch).activity).toBe(
        scope === "whole" ? "Review queued" : "File review queued",
      );
      expect(branchFileReviews(branches).visibleFile(files[0].path)).toEqual(
        files[0],
      );
      expect(branches.review.value?.overview).toEqual(report);
      branches.cancel();
      await queued;
      expect(branches.completed.value.size).toBe(2);
      expect(branches.card(data.branch).level).toBe(report.level);
      expect(compare).toHaveBeenCalledOnce();
      expect(run).not.toHaveBeenCalled();
      expect(oneFile).not.toHaveBeenCalled();
    } finally {
      other.resolve(report);
      await busy;
    }
  },
);

it.each(["cancel", "failure"] as const)(
  "checks which streamed file results were actually saved after %s",
  async (outcome) => {
    const { branches, compare, run, oneFile } = await setup();
    const finish = deferred<void>();
    const readBack = deferred<BranchComparison>();
    compare.mockReturnValueOnce(readBack.promise);
    run.mockImplementationOnce(async () => {
      await finish.promise;
      throw new Error("Review interrupted.");
    });
    const working = branches.runReview();
    run.mock.calls[0][7]?.({ kind: "file-done", revision, file: files[0] });
    expect(branches.completed.value.get(files[0].path)).toEqual(files[0]);
    if (outcome === "cancel") branches.cancel();
    finish.resolve();
    await vi.waitFor(() => expect(compare).toHaveBeenCalledTimes(2));
    expect(branches.restoring.value).toBe(true);
    await branches.writeOverview();
    expect(run).toHaveBeenCalledOnce();
    // Cancellation beat the batch save; synthesis failure followed the batch save.
    readBack.resolve(
      outcome === "cancel" ? data : { ...data, cached: { files: [files[0]] } },
    );
    await working;
    await vi.waitFor(() => expect(branches.restoring.value).toBe(false));
    expect(branches.completed.value.has(files[0].path)).toBe(
      outcome === "failure",
    );
    oneFile.mockResolvedValueOnce(files[1]);
    await branches.runFile(files[1].path);
    const overview: BranchReview = { overview: report, files, revision };
    run.mockResolvedValueOnce(overview);
    await branches.writeOverview();
    expect(run).toHaveBeenCalledTimes(outcome === "failure" ? 2 : 1);
    expect(branches.review.value).toEqual(
      outcome === "failure" ? overview : undefined,
    );
  },
);

it("restores the previous committed file and overview when streamed replacements never commit", async () => {
  const saved = { files, overview: report };
  const { branches, run } = await setup(saved);
  const fresh = {
    ...files[0],
    report: { ...files[0].report, level: "dangerous" as const },
  };
  run.mockImplementationOnce(async (...args) => {
    args[7]?.({ kind: "file-done", revision, file: fresh });
    throw new Error("Verification failed.");
  });
  await branches.runReview();
  expect(branches.error.value).toBe("Verification failed.");
  expect(branches.completed.value.get(files[0].path)).toEqual(files[0]);
  expect(branches.completed.value.size).toBe(2);
  expect(branches.review.value?.overview).toEqual(report);
});

it.each(["file", "overview", "whole"] as const)(
  "restores a committed %s result despite losing every progress event and the final reply",
  async (scope) => {
    const { branches, compare, oneFile, run } = await setup({
      files,
      overview: report,
    });
    const replacement = { ...report, summary: "Changed after verification." };
    const next = {
      ...files[0],
      report: { ...files[0].report, summary: replacement.summary },
    };
    const cached =
      scope === "file"
        ? { files: [next, files[1]] }
        : { files: scope === "whole" ? [next] : files, overview: replacement };
    compare.mockResolvedValueOnce({ ...data, cached });
    const lostReply = new Error(
      "The connection closed before the review finished.",
    );
    if (scope === "file") {
      oneFile.mockRejectedValueOnce(lostReply);
      await branches.runFile(next.path);
      expect(branches.fileActivity.value?.error).toBe(lostReply.message);
    } else {
      run.mockRejectedValueOnce(lostReply);
      if (scope === "overview") await branches.writeOverview();
      else await branches.runReview();
      expect(branches.error.value).toBe(lostReply.message);
    }
    expect(compare).toHaveBeenCalledTimes(2);
    expect([...branches.completed.value.values()]).toEqual(cached.files);
    expect(branches.review.value?.overview).toEqual(cached.overview);
  },
);
