import type {
  BranchComparison,
  BranchReview,
  CachedFileReport,
} from "@workspace/core/contracts";
import { assert, expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { apiKey } from "../../src/api/injection";
import BranchDetails from "../../src/branches/BranchDetails.vue";
import { branchFileReviews } from "../../src/branches/branch-file-list";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { deferred, launch, repo, report } from "../workspace/fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

const head = "a".repeat(40);
const revision = "b".repeat(64);
const file: CachedFileReport = {
  path: "private-finance.ts",
  fingerprint: "f".repeat(64),
  report: { ...report, findings: [], reviewedHead: head },
};
const overview = {
  ...report,
  chatId: "a".repeat(64),
  summary:
    "There are two main changes implemented in this PR.\n\n### New output\n- A message is shown.\n\n### New input\n- The command accepts a name.",
};
const data: BranchComparison = {
  branch: "topic/private-finance",
  defaultBranch: "trunk",
  head,
  base: "b".repeat(40),
  mergeBase: "c".repeat(40),
  revision,
  files: {
    items: [
      {
        path: file.path,
        status: "added",
        partial: false,
        patch: "+a",
        fingerprint: file.fingerprint,
      },
    ],
    truncated: false,
  },
  commits: { items: [], truncated: false },
};

function setup(automatic: boolean) {
  const {
    api,
    controller: { branches },
    pinia,
    prefs,
  } = launch();
  const profile = useWorkspaceProfile();
  profile.settings.selectedBranches = { [repo]: [data.branch] };
  prefs.autoSummarise = automatic;
  profile.ready = true;
  const compare = vi.spyOn(api, "getBranchComparison").mockResolvedValue(data);
  const run = vi.spyOn(api, "reviewBranch");
  const render = (tab?: string, selectedFile?: string) =>
    renderToString(
      createSSRApp({
        render: () =>
          h(BranchDetails, {
            controller: branches,
            fileReviews: branchFileReviews(branches),
            narrow: false,
            chatOpen: false,
            tab,
            selectedFile,
          }),
      })
        .use(pinia)
        .provide(apiKey, api),
    );
  return { api, branches, compare, prefs, run, render };
}

it.each([false, true])(
  "keeps saved branch actions disabled while loading (previously opened: %s)",
  async (reopen) => {
    const { branches, compare, render } = setup(false);
    const saved = { ...data, cached: { files: [file], overview } };
    if (reopen) {
      compare.mockResolvedValueOnce(saved);
      await branches.open(data.branch);
      branches.close();
    }
    const pending = deferred<BranchComparison>();
    compare.mockReturnValueOnce(pending.promise);
    const opening = branches.open(data.branch);
    const loading = await render();
    expect(loading).toMatch(
      /<button[^>]*aria-label="Review all files: whole branch"[^>]*disabled/,
    );
    expect(loading).toMatch(
      /<button[^>]*aria-label="Conversations"[^>]*disabled/,
    );
    expect(loading).toContain(
      "Conversations are unavailable while the review is loading.",
    );
    expect(loading).toMatch(
      /<button[^>]*aria-label="Rewrite overview: branch overview"[^>]*disabled/,
    );
    expect(loading).toMatch(
      /<button[^>]*disabled[^>]*aria-description="You can ask a question when the review finishes loading."/,
    );
    pending.resolve(saved);
    await opening;
    const loaded = await render();
    expect(loaded).toContain(
      'aria-label="Review all files again: whole branch"',
    );
    expect(loaded).toContain('aria-label="Conversations"');
    expect(loaded).not.toMatch(
      /<button[^>]*aria-label="(?:Conversations|Review all files again: whole branch|Rewrite overview: branch overview)"[^>]*disabled/,
    );
  },
);

it.each(["finished", "interrupted"])(
  "shows a failed file’s saved report separately when synthesis is %s, including after reopening",
  async (synthesis) => {
    const { api, branches, compare, run, render } = setup(false);
    const other = { ...file, path: "other.ts" };
    const listed = {
      ...data,
      files: {
        ...data.files,
        items: [
          ...data.files.items,
          { ...data.files.items[0], path: other.path },
        ],
      },
    };
    const fresh = {
      ...other,
      report: { ...other.report, summary: "New assessment." },
    };
    const partial = { ...overview, failedFilePaths: [file.path] };
    const batch = { files: [fresh], retainedFiles: [file] };
    compare.mockResolvedValueOnce({
      ...listed,
      cached: { files: [file, other], overview },
    });
    compare.mockResolvedValue({
      ...listed,
      cached: {
        ...batch,
        ...(synthesis === "finished" && { overview: partial }),
      },
    });
    await branches.open(data.branch);
    // Neither receipt nor restoration may depend on the progress stream.
    if (synthesis === "finished")
      run.mockResolvedValueOnce({ revision, overview: partial, ...batch });
    else run.mockRejectedValueOnce(new Error("Synthesis failed."));
    await branches.runReview();
    async function checkMixedResult() {
      expect(branches.review.value?.overview).toEqual(
        synthesis === "finished" ? partial : undefined,
      );
      expect(await render()).toContain("1 of 2 eligible files reviewed");
      const selected = await render("files", file.path);
      expect(selected).toContain("Only the wording changes.");
      expect(selected).toContain("Review failed:");
      expect(selected).toContain("Showing the last successful file review.");
    }
    await checkMixedResult();
    branches.close();
    await branches.open(data.branch);
    await checkMixedResult();
    vi.spyOn(api, "reviewBranchFile").mockResolvedValueOnce(file);
    await branches.runFile(file.path);
    expect(await render()).toContain("2 of 2 eligible files reviewed");
    const selected = await render("files", file.path);
    expect(selected).not.toContain("Review failed:");
    expect(selected).not.toContain("Showing the last successful file review.");
  },
);

it("opens with file progress, publishes each assessment, then shows the finished branch overview", async () => {
  const { branches, run, render } = setup(true);
  const activity = captureActivity(webActivity);
  const pending = deferred<BranchReview>();
  run.mockReturnValue(pending.promise);
  await branches.open(data.branch);
  expect(run).toHaveBeenCalledTimes(1);
  const progress = run.mock.calls[0][7];
  assert.isDefined(progress);
  progress({ kind: "files-listed", revision, total: 1 });
  progress({ kind: "file-start", revision, path: file.path });
  progress({ kind: "file-done", revision: "wrong", file });
  expect(branches.completed.value.size).toBe(0);
  progress({ kind: "file-done", revision, file });
  expect(branches.completed.value.get(file.path)).toEqual(file);
  expect(branches.review.value).toBeUndefined();
  expect(branches.progress.value?.fileCount?.checked).toBe(1);
  progress({ kind: "synthesis", revision, writing: true });
  const writing = await render();
  expect(writing).toContain("writing the final branch overview");
  expect(writing).toContain("Cancel review: whole branch");
  expect(writing).not.toContain('aria-label="Conversations"');
  pending.resolve({ revision, overview, files: [file] });
  await vi.waitFor(() =>
    expect(branches.review.value?.overview).toEqual(overview),
  );
  const html = await render();
  for (const text of [
    "There are two main changes on this branch.",
    "1 of 1 eligible file reviewed",
    "Risk by area",
    "Rewrite overview",
    "Review all files again",
    "Ask Hodges",
    'aria-label="Conversations"',
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/Comment on PR/);
  const cardStart = html.indexOf('class="hodges-report');
  expect(html.slice(0, cardStart)).toContain("tab-risk");
  const card = html.slice(cardStart);
  expect(card.slice(0, card.indexOf("</fieldset>"))).not.toContain(
    "risk-label",
  );
  expect(activity).toContainEqual(
    expect.objectContaining({
      action: "queueAutomaticBranch",
      outcome: "completed",
    }),
  );
  expect(JSON.stringify(activity)).not.toMatch(
    /private-finance|github\.com|Updated text/,
  );
});

it.each([false, true])(
  "replaces the saved overview with body progress while reviewing (overview only: %s)",
  async (overviewOnly) => {
    const { branches, compare, run, render } = setup(false);
    compare.mockResolvedValue({
      ...data,
      cached: { files: [file], overview },
    });
    await branches.open(data.branch);
    expect(await render()).toContain(
      "There are two main changes on this branch.",
    );
    const pending = deferred<BranchReview>();
    run.mockReturnValueOnce(pending.promise);
    const reviewing = overviewOnly
      ? branches.writeOverview()
      : branches.runReview();
    async function checkProgress(label: string) {
      const html = await render();
      const cardStart = html.indexOf('class="hodges-report');
      const toolbar = html.slice(0, cardStart);
      const card = html.slice(cardStart);
      const barEnd = card.indexOf("</fieldset>") + "</fieldset>".length;
      const bar = card.slice(0, barEnd);
      if (overviewOnly) {
        expect(toolbar).toMatch(
          /<button[^>]*aria-label="Conversations"[^>]*disabled/,
        );
        expect(toolbar).toMatch(
          /<button[^>]*aria-label="Review all files again: whole branch"[^>]*disabled/,
        );
        expect(toolbar).not.toContain("Cancel review");
        expect(bar).toContain('aria-label="Cancel review: branch overview"');
        expect(bar).not.toContain("Ask Hodges");
      } else {
        expect(toolbar).not.toContain('aria-label="Conversations"');
        expect(toolbar).not.toContain("Review all files");
        expect(toolbar).toContain('aria-label="Cancel review: whole branch"');
        expect(bar).not.toContain("Cancel review");
        expect(bar).not.toContain("Ask Hodges");
      }
      expect(bar).not.toContain("review-progress");
      const body = card.slice(barEnd);
      expect(body).toContain("report-progress");
      expect(body).toContain("motion-safe:animate-spin");
      expect(body).toContain(label);
      expect(body).not.toContain("There are two main changes on this branch.");
      expect(body).not.toContain("Risk by area");
    }
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await checkProgress(
      overviewOnly
        ? "preparing the branch overview"
        : "updating the branch overview",
    );
    const progress = run.mock.calls[0][7];
    assert.isDefined(progress);
    progress({ kind: "synthesis", revision, writing: true });
    await checkProgress("writing the final branch overview");
    const updated = { ...overview, summary: "The updated branch overview." };
    pending.resolve({ revision, overview: updated, files: [file] });
    await reviewing;
    const html = await render();
    expect(html).toContain(updated.summary);
    expect(html).toContain("Ask Hodges");
    expect(html).not.toContain("report-progress");
    expect(html).not.toMatch(
      /<button[^>]*aria-label="Conversations"[^>]*disabled/,
    );
  },
);

it.each(["whole", "overview"] as const)(
  "shows a restart message instead of overview actions after cancelling a %s review",
  async (scope) => {
    const { branches, compare, run, render } = setup(false);
    compare.mockResolvedValue({
      ...data,
      cached: { files: [file], overview },
    });
    await branches.open(data.branch);
    const pending = deferred<BranchReview>();
    run.mockReturnValueOnce(pending.promise);
    const working =
      scope === "whole" ? branches.runReview() : branches.writeOverview();
    if (scope === "whole")
      run.mock.calls[0][7]?.({ kind: "file-done", revision, file });
    await branches.cancel();
    const html = await render();
    expect(html).toContain('aria-label="Review all files again: whole branch"');
    const card = html.slice(html.indexOf('class="hodges-report'));
    expect(card).toContain(
      "Review cancelled. Choose <strong>Review all files again</strong> to restart.",
    );
    expect(card).not.toMatch(
      /Ask Hodges|Rewrite overview|Write overview|There are two main changes/,
    );
    expect(branches.completed.value.get(file.path)).toEqual(file);
    pending.resolve({ revision, overview, files: [file] });
    await working;
    expect(await render()).toContain("Review cancelled.");
    const updated = { ...overview, summary: "Restarted branch overview." };
    run.mockResolvedValueOnce({ revision, overview: updated, files: [file] });
    await branches.runReview();
    const restarted = await render();
    expect(restarted).toContain(updated.summary);
    expect(restarted).toContain("Ask Hodges");
    expect(restarted).not.toContain("Review cancelled.");
  },
);

it("browses without inference, reviews one file, and rewrites from host-owned evidence", async () => {
  const { api, branches, compare, run, render } = setup(false);
  const activity = captureActivity(webActivity);
  const assess = vi
    .spyOn(api, "reviewBranchFile")
    .mockRejectedValueOnce(new Error("File assessment failed."))
    .mockResolvedValue(file);
  run.mockResolvedValue({ revision, overview, files: [file] });
  compare.mockResolvedValue({
    ...data,
    cached: { files: [file], overview },
  });
  await branches.open(data.branch);
  expect(run).not.toHaveBeenCalled();
  await branches.runFile(file.path);
  expect(branches.fileActivity.value?.error).toBe("File assessment failed.");
  expect(branches.review.value?.overview).toEqual(overview);
  expect(branches.completed.value.get(file.path)).toEqual(file);
  await branches.refresh();
  expect(branches.review.value?.overview).toEqual(overview);
  expect(branches.completed.value.get(file.path)).toEqual(file);
  await branches.runFile(file.path);
  expect(assess).toHaveBeenCalledTimes(2);
  expect(branches.fileActivity.value).toBeUndefined();
  expect(branches.hostFiles.value.has(file.path)).toBe(false);
  expect(branches.completed.value.get(file.path)).toEqual(file);
  expect(await render()).toContain("Write overview: branch overview");
  await branches.writeOverview();
  expect(run.mock.calls[0][6]).toEqual({ overviewOnly: true });
  branches.close();
  compare.mockResolvedValue({ ...data, cached: { files: [file], overview } });
  await branches.open(data.branch);
  expect(branches.review.value?.overview).toEqual(overview);
  expect(assess).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenCalledTimes(1);
  expect(
    activity
      .filter((entry) => entry.outcome === "completed")
      .map((entry) => entry.action),
  ).toEqual(["queueBranchFile", "queueBranchFile", "queueManualBranch"]);
  expect(JSON.stringify(activity)).not.toMatch(
    /private-finance|github\.com|File assessment failed/,
  );
});

it.each([false, true])(
  "starts one manual whole-branch review from the card and can repeat it (automatic: %s)",
  async (automatic) => {
    const { branches, compare, run } = setup(automatic);
    const activity = captureActivity(webActivity);
    const pending = deferred<BranchReview>();
    const result = { revision, overview, files: [file] };
    run.mockReturnValueOnce(pending.promise).mockResolvedValue(result);
    await branches.reviewCard(data.branch);
    await branches.reviewCard(data.branch);
    expect(branches.selected.value).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
    pending.resolve(result);
    await vi.waitFor(() =>
      expect(branches.card(data.branch).level).toBe(overview.level),
    );
    compare.mockResolvedValue({ ...data, cached: { files: [file], overview } });
    await branches.reviewCard(data.branch);
    expect(run).toHaveBeenCalledTimes(2);
    expect(
      activity
        .filter((entry) => entry.outcome === "completed")
        .map((entry) => entry.action),
    ).toEqual(["queueManualBranch", "queueManualBranch"]);
  },
);

it("cancels automatic work when disabled and ignores later events and completion", async () => {
  const { branches, prefs, run } = setup(true);
  const pending = deferred<BranchReview>();
  run.mockReturnValue(pending.promise);
  await branches.open(data.branch);
  const [, , , signal, , , , progress] = run.mock.calls[0];
  prefs.autoSummarise = false;
  expect(signal.aborted).toBe(true);
  progress?.({ kind: "file-done", revision, file });
  pending.resolve({ revision, overview, files: [file] });
  await pending.promise;
  expect(branches.completed.value.size).toBe(0);
  expect(branches.review.value).toBeUndefined();
  expect(branches.reviewing.value).toBe(false);
  expect(branches.notice.value).toMatch(/cancelled/);
});

it("restores a reviewed comparison without inference and honors the new-commit preference on refresh", async () => {
  const { branches, compare, prefs, run } = setup(true);
  prefs.autoReviewNewHead = false;
  compare.mockResolvedValueOnce({
    ...data,
    cached: { files: [file], overview },
  });
  await branches.open(data.branch);
  expect(branches.review.value?.overview).toEqual(overview);
  const next = { ...data, head: "d".repeat(40), revision: "e".repeat(64) };
  compare.mockResolvedValue(next);
  await branches.refresh();
  expect(branches.review.value).toBeUndefined();
  expect(branches.completed.value.size).toBe(0);
  expect(run).not.toHaveBeenCalled();
  run.mockResolvedValueOnce({
    revision: next.revision,
    overview,
    files: [file],
  });
  await branches.runReview();
  expect(run.mock.calls[0][2]).toBe(next.revision);
});
