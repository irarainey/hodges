import type {
  BranchComparison,
  BranchReview,
  CachedFileReport,
  FileReport,
  PullDraft,
} from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { createSSRApp, effectScope, h, ref, type VNode } from "vue";
import { renderToString } from "vue/server-renderer";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { apiKey } from "../../src/api/injection";
import BranchCommits from "../../src/branches/BranchCommits.vue";
import BranchDetails from "../../src/branches/BranchDetails.vue";
import BranchFiles from "../../src/branches/BranchFiles.vue";
import BranchSection from "../../src/branches/BranchSection.vue";
import { branchFileReviews } from "../../src/branches/branch-file-list";
import { useCreatePull } from "../../src/branches/create-pull";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import ChangedFiles from "../../src/review/files/ChangedFiles.vue";
import { groupChangedFiles } from "../../src/review/files/file-list";
import { useWorkspace } from "../../src/workspace/workspace";
import { deferred, launch, repo, report } from "../workspace/fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

const head = "a".repeat(40);
const patch = "@@ -1 +1 @@\n-old\n+<ScRiPt data-note>example</ScRiPt>";
const assessment: FileReport = {
  ...report,
  level: "risky",
  scores: fixtureScores(3),
  findings: [
    {
      side: "after",
      startLine: 1,
      endLine: 1,
      kind: "access",
      area: "security",
      comment: "Check who can read the updated value.",
    },
  ],
};
const comparison: BranchComparison = {
  branch: "topic",
  defaultBranch: "trunk",
  head,
  base: "b".repeat(40),
  mergeBase: "c".repeat(40),
  revision: "a".repeat(64),
  files: {
    truncated: true,
    items: [
      {
        path: "new.ts",
        status: "renamed",
        previousPath: "old.ts",
        patch,
        fingerprint: "new",
        partial: false,
      },
      {
        path: "next.ts",
        status: "modified",
        patch,
        fingerprint: "next",
        partial: false,
      },
      { path: "large.md", status: "modified", patch, partial: true },
      { path: "absent.txt", status: "added", partial: true },
    ],
  },
  commits: {
    truncated: true,
    items: [
      { id: head, message: "Guard a value\n\nDetailed text.", committedAt: 0 },
    ],
  },
  cached: {
    files: ["new", "next"].map((id) => ({
      path: `${id}.ts`,
      fingerprint: id,
      report: {
        ...assessment,
        chatId: id === "new" ? "a".repeat(64) : "b".repeat(64),
      },
      discussed: id === "new" ? (true as const) : undefined,
    })),
  },
};

async function open(initial = comparison) {
  const {
    controller: { branches },
    api,
    pinia,
  } = launch();
  const profile = useWorkspaceProfile();
  vi.spyOn(api, "getBranchHead").mockResolvedValue({ head, mayRestore: false });
  profile.settings.autoSummarise = false;
  profile.settings.selectedBranches = { [repo]: ["topic"] };
  profile.ready = true;
  vi.spyOn(api, "getBranchComparison").mockResolvedValue(initial);
  const comments = vi.spyOn(api, "getInlineComments");
  await branches.open("topic");
  useWorkspace(pinia).diffLayout = "inline";
  function render(view: VNode) {
    return renderToString(
      createSSRApp({ render: () => view })
        .provide(apiKey, api)
        .use(pinia),
    );
  }
  const reviews = branchFileReviews(branches);
  const renderFiles = () =>
    render(h(BranchFiles, { controller: branches, reviews }));
  return { branches, api, comments, reviews, renderFiles, render };
}

const reviewed = {
  ...comparison,
  cached: { files: comparison.cached?.files ?? [], overview: report },
};

it.each(["whole", "overview"] as const)(
  "waits for a completed overview and updates creation during a %s re-review",
  async (scope) => {
    const { branches, api, reviews, render } = await open();
    const generate = vi.spyOn(api, "generatePullDraft");
    const show = (canCreatePull: boolean) =>
      render(
        h(BranchDetails, {
          controller: branches,
          fileReviews: reviews,
          narrow: false,
          chatOpen: false,
          canCreatePull,
        }),
      );
    expect(await show(true)).not.toContain("Create PR");
    const savedRead = deferred<BranchComparison>();
    vi.mocked(api.getBranchComparison).mockReturnValueOnce(savedRead.promise);
    const loading = branches.refresh();
    const loadingCreate = (await show(true)).match(
      /<button[^>]*title="Generate a title[^"]*"[^>]*>/,
    )?.[0];
    expect(loadingCreate).toMatch(/\sdisabled(?:\s|=|>)/);
    expect(await show(false)).not.toContain("Create PR");
    savedRead.resolve(reviewed);
    await loading;
    expect(await show(false)).not.toContain("Create PR");
    const html = await show(true);
    expect(html).toContain("Create PR…");
    expect(html).toMatch(
      /<button[^>]*data-variant="quiet"[^>]*Generate a title/,
    );
    expect(html).not.toContain("quick_pull");
    expect(generate).not.toHaveBeenCalled();
    const pending = deferred<BranchReview>();
    vi.spyOn(api, "reviewBranch").mockReturnValueOnce(pending.promise);
    const running =
      scope === "whole" ? branches.runReview() : branches.writeOverview();
    const busy = await show(true);
    if (scope === "overview") {
      expect(busy).toContain("Create PR…");
      const create = busy.match(
        /<button[^>]*title="Generate a title[^"]*"[^>]*>/,
      )?.[0];
      expect(create).toMatch(/\sdisabled(?:\s|=|>)/);
      expect(await show(false)).not.toContain("Create PR");
    } else expect(busy).not.toContain("Create PR");
    const cancel = busy.match(
      scope === "whole"
        ? /<button[^>]*aria-label="Cancel review: whole branch"[^>]*>/
        : /<button[^>]*aria-label="Cancel review: branch overview"[^>]*>/,
    )?.[0];
    expect(cancel).toContain('data-variant="quiet"');
    expect(cancel).not.toMatch(/\sdisabled(?:\s|=|>)/);
    pending.resolve({
      revision: comparison.revision,
      files: [],
      overview: report,
    });
    await running;
    const finished = await show(true);
    expect(finished).toContain("Create PR…");
    const create = finished.match(
      /<button[^>]*title="Generate a title[^"]*"[^>]*>/,
    )?.[0];
    expect(create).not.toMatch(/\sdisabled(?:\s|=|>)/);
  },
);

async function createAction() {
  const { branches, api } = await open(reviewed);
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const allowed = ref(true);
  const action = scope.run(() => useCreatePull(branches, () => allowed.value));
  expect.assert(action);
  const generate = vi.spyOn(api, "generatePullDraft");
  return { action, generate, allowed, branches, api };
}

it("keeps creation visible but blocks and aborts drafts while an overview is being rewritten", async () => {
  const { action, generate, branches, api } = await createAction();
  const open = vi.fn();
  vi.stubGlobal("window", { desktopApi: {}, open });
  const draft = deferred<PullDraft>();
  generate.mockReturnValueOnce(draft.promise);
  const drafting = action.create();
  const pending = deferred<BranchReview>();
  vi.spyOn(api, "reviewBranch").mockReturnValueOnce(pending.promise);
  const rewriting = branches.writeOverview();
  expect(action.visible.value).toBeDefined();
  expect(action.eligible.value).toBeUndefined();
  expect(generate.mock.lastCall?.[3].aborted).toBe(true);
  await action.create();
  expect(generate).toHaveBeenCalledOnce();
  draft.resolve({ title: "Obsolete title", bullets: ["Obsolete detail."] });
  await drafting;
  expect(open).not.toHaveBeenCalled();
  pending.resolve({
    revision: comparison.revision,
    files: reviewed.cached.files,
    overview: report,
  });
  await rewriting;
  expect(action.eligible.value).toBeDefined();
});

it("generates once, shows busy state, then opens the form with a title and bullets on desktop", async () => {
  const { action, generate } = await createAction();
  const open = vi.fn();
  vi.stubGlobal("window", { desktopApi: {}, open });
  const draft = deferred<PullDraft>();
  generate.mockReturnValueOnce(draft.promise);
  const pending = action.create();
  expect(action.busy.value).toBe(true);
  await action.create();
  expect(generate).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  draft.resolve({ title: "Keep A & B", bullets: ["Restore A.", "Save B."] });
  await pending;
  expect(open).toHaveBeenCalledWith(
    `${repo}/compare/trunk...topic?quick_pull=1&title=Keep+A+%26+B&body=-+Restore+A.%0A-+Save+B.`,
    "_blank",
    "noopener,noreferrer",
  );
  expect(action.busy.value).toBe(false);
});

it("reserves a browser tab during the click and closes it on failure or lost eligibility", async () => {
  const { action, generate, allowed } = await createAction();
  const link = { href: "", click: vi.fn() };
  const tab = {
    document: { body: {}, createElement: () => link },
    close: vi.fn(),
  };
  const open = vi.fn(() => tab);
  vi.stubGlobal("window", { open });
  generate.mockRejectedValueOnce(new Error("private-failure"));
  await action.create();
  expect(action.error.value).toContain("Try again");
  expect(action.busy.value).toBe(false);
  expect(tab.close).toHaveBeenCalledOnce();
  const draft = deferred<PullDraft>();
  generate.mockReturnValueOnce(draft.promise);
  const pending = action.create();
  expect(open).toHaveBeenCalledTimes(2);
  allowed.value = false;
  expect(generate.mock.lastCall?.[3].aborted).toBe(true);
  expect(tab.close).toHaveBeenCalledTimes(2);
  draft.resolve({ title: "Stale title", bullets: ["Stale description."] });
  await pending;
  expect(link.click).not.toHaveBeenCalled();
  allowed.value = true;
  generate.mockResolvedValueOnce({
    title: "Keep drafts",
    bullets: ["Save edits."],
  });
  await action.create();
  expect(link.href).toBe(
    `${repo}/compare/trunk...topic?quick_pull=1&title=Keep+drafts&body=-+Save+edits.`,
  );
  expect(link.click).toHaveBeenCalledOnce();
});

it("adds collapsed sources to the branch overview while leaving older saved explanations unchanged", async () => {
  const { branches, api, reviews, render } = await open();
  const show = () =>
    render(
      h(BranchDetails, {
        controller: branches,
        fileReviews: reviews,
        narrow: false,
        chatOpen: false,
      }),
    );
  vi.mocked(api.getBranchComparison).mockResolvedValueOnce({
    ...comparison,
    cached: {
      ...comparison.cached,
      files: comparison.cached?.files ?? [],
      overview: report,
    },
  });
  await branches.refresh();
  expect(await show()).not.toContain("data-source-section");
  vi.mocked(api.getBranchComparison).mockResolvedValueOnce({
    ...comparison,
    cached: {
      files: comparison.cached?.files ?? [],
      overview: {
        ...report,
        summary:
          "There are two main changes implemented in this PR.\n\n### Jobs resume\n- Restore work.\n\n### Drafts survive\n- Keep local edits.",
        sources: {
          revision: comparison.revision,
          sections: [{ paths: ["new.ts", "next.ts"] }, { paths: ["next.ts"] }],
        },
      },
    },
  });
  await branches.refresh();
  const html = await show();
  expect(html).toContain('data-source-section="0"');
  expect(html).toContain("2 files");
  expect(html).not.toMatch(/<details[^>]*data-source-section="0"[^>]* open/);
  expect(html).not.toContain("Supporting changed files");
});

it("groups branch files, offers the risk filter, and leaves incomplete or missing diffs out of review", async () => {
  const { renderFiles, comments } = await open();
  const html = await renderFiles();
  expect(html).toContain('aria-label="Code"');
  expect(html).toContain('aria-label="Documentation"');
  expect(html).toContain('aria-label="Risk level"');
  expect(html).toContain("file list is incomplete");
  expect(html).toContain("Previously old.ts");
  expect(html).toContain('aria-label="Review again: new.ts"');
  expect(html).toContain("The text diff is incomplete.");
  expect(html).toContain(
    'aria-label="Open review and conversation for new.ts"',
  );
  expect(html).not.toContain(
    'aria-label="Open review and conversation for next.ts"',
  );
  expect(html).not.toMatch(
    /Review again: (large\.md|absent\.txt)|Ask Hodges|\/pull\//,
  );
  expect(html).not.toMatch(/<script[\s/>]/i);
  expect(comments).not.toHaveBeenCalled();
});

it("displays the file assessment and anchored notes only on the matching branch diff, without PR-only actions", async () => {
  const { render, reviews, comments } = await open();
  const files = comparison.files.items;
  const rankedGroups = groupChangedFiles(files).map(({ label, files }) => ({
    label,
    ranked: files.map((file) => ({
      file,
      report: reviews.visibleFile(file.path)?.report,
    })),
  }));
  const expanded = (selected: string) =>
    render(
      h(ChangedFiles, {
        selected,
        collapsedGroups: [],
        files,
        reviews,
        rankedGroups,
        riskFilter: "all",
        revision: comparison.revision,
        repository: repo,
      }),
    );
  const html = await expanded("new.ts");
  for (const text of [
    'aria-label="Hodges file review"',
    "Risk by area",
    "Updated text.",
    'aria-label="Next file review"',
    'aria-label="Explain these lines"',
    "Ask Hodges",
    "Jump to note",
    "Check who can read",
    "annotated-line",
    "&lt;ScRiPt data-note&gt;",
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(
    /View saved chat|Comment on PR|Open the PR|\/pull\//,
  );
  expect(html).not.toMatch(/<script[\s/>]/i);
  const partial = await expanded("large.md");
  expect(partial).toContain("Only part of the diff");
  expect(partial).toMatch(/data-patch-row="2" class="[^"]*\badded\b/);
  expect(partial).not.toContain("Jump to note");
  expect(partial).not.toContain("Explain these lines");
  expect(comments).not.toHaveBeenCalled();
});

it("shows cancellation on the active branch file while disabling competing work", async () => {
  const { branches, renderFiles, api } = await open();
  const response = deferred<CachedFileReport>();
  const call = vi
    .spyOn(api, "reviewBranchFile")
    .mockReturnValue(response.promise);
  const pending = branches.runFile("next.ts");
  try {
    const html = await renderFiles();
    expect(html).toContain('aria-label="Cancel review: next.ts"');
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Review again: new\.ts")(?=[^>]* disabled)[^>]*>/,
    );
    expect(call.mock.lastCall?.[3]).toBe("next.ts");
  } finally {
    branches.cancelFile("next.ts");
    response.resolve({
      path: "next.ts",
      fingerprint: "next",
      report: assessment,
    });

    await pending;
  }
});

it("offers a targeted review for a deferred diff and anchors no notes to the absent preview", async () => {
  const { branches, api, reviews, render } = await open();
  const entry = {
    path: "late.ts",
    status: "added" as const,
    partial: true,
    deferred: true as const,
  };
  vi.mocked(api.getBranchComparison).mockResolvedValueOnce({
    ...comparison,
    files: { truncated: false, items: [entry] },
    cached: undefined,
  });
  await branches.refresh();
  const result = {
    path: entry.path,
    fingerprint: "verified",
    report: { ...assessment, chatId: "d".repeat(64) },
  };
  const run = vi.spyOn(api, "reviewBranchFile").mockResolvedValue(result);
  const expanded = () =>
    render(
      h(ChangedFiles, {
        selected: entry.path,
        collapsedGroups: [],
        files: [entry],
        reviews,
        rankedGroups: [
          {
            label: "Code",
            ranked: [
              {
                file: entry,
                report: reviews.visibleFile(entry.path)?.report,
              },
            ],
          },
        ],
        riskFilter: "all",
        revision: comparison.revision,
        repository: repo,
      }),
    );
  const before = await expanded();
  expect(before).toContain("preview budget");
  expect(before).toContain('aria-label="Review again: late.ts"');
  await branches.runFile(entry.path);
  expect(run).toHaveBeenCalledOnce();
  expect(reviews.currentChatId(entry.path)).toBe(result.report.chatId);
  const after = await expanded();
  expect(after).toContain("Notes from the reviewed diff");
  expect(after).not.toContain("Explain these lines");
  expect(after).not.toContain("Jump to note");
});

it("marks discussions only for exact current file and overview reports, retiring them on refresh", async () => {
  const { branches, reviews, api, renderFiles } = await open();
  const newer = "c".repeat(64),
    overviewId = "d".repeat(64);
  const next = comparison.cached?.files.find((file) => file.path === "next.ts");
  expect.assert(next?.report.chatId);
  const oldId = next.report.chatId;
  expect(reviews.currentChatIds.value).toEqual(
    new Set(["a".repeat(64), oldId]),
  );
  reviews.noteDiscussion(oldId);
  expect(await renderFiles()).toContain(
    'aria-label="Open review and conversation for next.ts"',
  );
  vi.mocked(api.getBranchComparison).mockResolvedValueOnce({
    ...comparison,
    revision: "e".repeat(64),
    cached: {
      files: [{ ...next, report: { ...next.report, chatId: newer } }],
      overview: { ...report, chatId: overviewId },
    },
  });
  await branches.refresh();
  expect(reviews.currentChatIds.value).toEqual(new Set([newer, overviewId]));
  reviews.noteDiscussion(oldId);
  expect(reviews.discussionId(next.path)).toBeUndefined();
  branches.close();
  expect(reviews.currentChatIds.value).toBeUndefined();
});

it("identifies which whole-branch review would be cancelled while a file is running", async () => {
  const { branches, renderFiles, api } = await open();
  const response = deferred<BranchReview>();
  const call = vi.spyOn(api, "reviewBranch").mockReturnValue(response.promise);
  const pending = branches.runReview();
  try {
    const progress = call.mock.lastCall?.[7];
    expect.assert(progress);
    progress({
      kind: "file-start",
      revision: comparison.revision,
      path: "new.ts",
      chunk: { completed: 1, total: 2 },
    });
    const html = await renderFiles();
    expect(html).toContain(
      'aria-label="Cancel review: whole branch (reviewing new.ts)"',
    );
    expect(html).toContain("Blocks reviewed: 1 of 2");
    expect(html).not.toContain("Cancel review: whole pull request");
  } finally {
    branches.cancel();
    response.resolve({
      revision: comparison.revision,
      overview: report,
      files: [],
    });
    await pending;
  }
});

it("shows a real linked commit, its date and head badge without offering PR-only operations", async () => {
  const { render } = await open();
  const html = await render(h(BranchCommits, { comparison, repository: repo }));
  expect(html).toContain("Only part of the branch commit list");
  expect(html).toContain('aria-label="Details for Guard a value"');
  expect(html).toContain(`href="${repo}/commit/${head}"`);
  expect(html).toContain('datetime="1970-01-01T00:00:00.000Z"');
  expect(html).toContain("Current head");
  expect(html).not.toMatch(/Review again|Review: commit|Ask Hodges|\/pull\//);
});

it("keeps each saved branch's counts and review status on its own card without opening other branches", async () => {
  const { branches, api, render } = await open();
  useWorkspaceProfile().settings.selectedBranches = {
    [repo]: ["topic", "not-opened"],
  };
  const sidebar = () => render(h(BranchSection, { controller: branches }));
  const selected = await sidebar();
  expect(selected).toContain('aria-label="Add a branch…"');
  expect(selected).toContain('aria-label="Actions for branch topic"');
  expect(selected).toContain('aria-pressed="true"');
  expect(selected).toContain("Partially reviewed");

  const response = deferred<BranchReview>();
  vi.spyOn(api, "reviewBranch").mockReturnValueOnce(response.promise);
  const pending = branches.runReview();
  branches.close();
  try {
    const cards = await sidebar();
    expect(cards).toContain("Reviewing files");
    const unopenedCard = cards.slice(
      cards.indexOf("Actions for branch not-opened"),
    );
    for (const placeholder of ["— files", "— commits", "Comparison not loaded"])
      expect(unopenedCard).toContain(placeholder);
    expect(unopenedCard).not.toMatch(
      /Reviewing files|4\+ files|1\+ commits|Overview risk/,
    );
  } finally {
    response.resolve({
      revision: comparison.revision,
      overview: report,
      files: [],
    });

    await pending;
  }
  const finished = await sidebar();
  for (const text of ["trunk", "4+ files", "1+ commits", "Overview risk"])
    expect(finished).toContain(text);
  expect(api.getBranchComparison).toHaveBeenCalledTimes(1);
});

it("requires a dropdown selection before Add, even when the filter exactly matches a branch", async () => {
  const { branches, api, render } = await open();
  const sidebar = () => render(h(BranchSection, { controller: branches }));
  vi.spyOn(api, "listBranches").mockResolvedValue({
    defaultBranch: "trunk",
    branches: ["topic", "next"],
    more: false,
  });
  expect(await sidebar()).not.toContain('aria-label="Branch to add"');
  await branches.picker.open();
  const form = (await sidebar()).match(
    /<form\b[^>]*aria-label="Add a branch"[\s\S]*?<\/form>/,
  )?.[0];
  expect(form).toContain('role="combobox"');
  expect(form).toContain('aria-label="Branch to add"');
  expect(branches.picker.matches.value).toEqual(["next"]);
  expect(form).toContain('type="submit" disabled');
  expect(form).toContain(">Add<");
  branches.picker.search("next");
  expect(await sidebar()).toContain('type="submit" disabled');
  branches.picker.choose("next");
  expect(await sidebar()).toContain('type="submit">');
  vi.spyOn(api, "updatePreferences").mockResolvedValue({
    ...useWorkspaceProfile().settings,
    selectedBranches: { [repo]: ["topic", "next"] },
  });
  await branches.save(branches.picker.choice.value, "add");
  const closed = await sidebar();
  expect(closed).not.toContain('aria-label="Branch to add"');
  expect(closed).toContain('aria-label="Actions for branch next"');
});
