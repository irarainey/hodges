import type { ReviewedPullDetails } from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { apiKey } from "../../src/api/injection";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import PullQueueRow from "../../src/review/queue/PullQueueRow.vue";
import PullDetails from "../../src/workspace/PullDetails.vue";
import { data, deferred, launch, pr, repo, report } from "./fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it.each([
  [{ state: { phase: "queued" } }, "Review queued"],
  [
    {
      state: { phase: "files", fileCount: { checked: 5, total: 8, reused: 4 } },
    },
    "Reviewing files",
  ],
  [
    {
      state: {
        phase: "running",
        overviewGroups: { completed: 3, total: 3 },
        writingSince: 0,
      },
    },
    "Generating overview",
  ],
  [{ state: { phase: "description" } }, "Checking description"],
  [{ commitPhase: "running" }, "Reviewing commit"],
] as const)(
  "shows only a spinner and a short progress label on the PR card: %j",
  async (progress, label) => {
    const { api, pinia } = launch();
    const html = await renderToString(
      createSSRApp({
        render: () =>
          h(PullQueueRow, {
            pr,
            repository: repo,
            assessment: { replacingOutdated: false },
            selected: false,
            newComments: false,
            refreshing: false,
            refreshDisabled: false,
            ...progress,
          }),
      })
        .provide(apiKey, api)
        .use(pinia),
    );
    expect(html).toContain(`title="${label}"`);
    expect(html).toContain(`${label}…`);
    expect(html).toContain("motion-safe:animate-spin");
    expect(html).not.toMatch(
      /role="timer"|groups ready|files checked|Not reviewed/,
    );
  },
);

it("names an overview rewrite separately from a whole review on a reviewed PR", async () => {
  const { controller, prefs, getDetails, api, pinia } = launch();
  prefs.autoSummarise = false;
  getDetails.mockResolvedValueOnce({
    ...data("a"),
    cached: {
      files: [],
      pull: {
        ...report,
        summary:
          "There are 14 main changes to review.\n\nExports now include the last 14 days.",
      },
    },
  });

  await controller.open(pr);
  const app = createSSRApp({
    render: () =>
      h(PullDetails, { controller, chatOpen: false, tab: "overview" }),
  })
    .provide(apiKey, api)
    .use(pinia);
  const html = await renderToString(app);
  expect(html).toContain(
    "There are fourteen main changes implemented in this PR.",
  );
  expect(html).toContain("Exports now include the last 14 days.");
  expect(html).toContain('aria-label="Rewrite overview: PR overview"');
  expect(html).toContain(
    'aria-label="Review all files again: whole pull request"',
  );
  const cardStart = html.indexOf('class="hodges-report');
  expect(html.slice(0, cardStart)).toContain("tab-risk");
  const card = html.slice(cardStart);
  expect(card.slice(0, card.indexOf("</fieldset>"))).not.toContain(
    "risk-label",
  );
});

it.each([false, true])(
  "keeps saved PR actions disabled while loading (previously opened: %s)",
  async (reopen) => {
    const { controller, prefs, getDetails, api, pinia } = launch();
    prefs.autoSummarise = false;
    const savedReport = { ...report, chatId: "a".repeat(64) };
    const saved = { ...data("a"), cached: { files: [], pull: savedReport } };
    if (reopen) {
      getDetails.mockResolvedValueOnce(saved);
      await controller.open(pr);
      controller.close();
    }
    const pending = deferred<ReviewedPullDetails>();
    getDetails.mockReturnValueOnce(pending.promise);
    const opening = controller.open(pr);
    const render = () =>
      renderToString(
        createSSRApp({
          render: () =>
            h(PullDetails, { controller, chatOpen: false, tab: "overview" }),
        })
          .provide(apiKey, api)
          .use(pinia),
      );
    const loading = await render();
    expect(loading).toMatch(
      /<button[^>]*aria-label="Review all files(?: again)?: whole pull request"[^>]*disabled/,
    );
    expect(loading).toMatch(
      /<button[^>]*aria-label="Conversations"[^>]*disabled/,
    );
    expect(loading).toContain(
      "Conversations are unavailable while the review is loading.",
    );
    expect(loading).toMatch(
      /<button[^>]*aria-label="Rewrite overview: PR overview"[^>]*disabled/,
    );
    getDetails.mock.lastCall?.[5]?.({
      title: pr.title,
      description: "Saved description",
      savedOverview: savedReport,
    });
    const preview = await render();
    expect(preview).toMatch(
      /<button[^>]*aria-label="Rewrite overview: PR overview"[^>]*disabled/,
    );
    expect(preview).toMatch(
      /<button[^>]*disabled[^>]*aria-description="You can ask a question when the review finishes loading."/,
    );
    pending.resolve(saved);
    await opening;
    const loaded = await render();
    expect(loaded).toContain(
      'aria-label="Review all files again: whole pull request"',
    );
    expect(loaded).toContain('aria-label="Conversations"');
    expect(loaded).not.toMatch(
      /<button[^>]*aria-label="(?:Conversations|Review all files again: whole pull request|Rewrite overview: PR overview)"[^>]*disabled/,
    );
  },
);

it.each(["whole", "overview"] as const)(
  "shows the appropriate toolbar and overview actions during a %s review",
  async (scope) => {
    const { controller, prefs, getDetails, summarise, api, pinia } = launch();
    prefs.autoSummarise = false;
    getDetails.mockResolvedValueOnce({
      ...data("a"),
      cached: { files: [], pull: report },
    });
    await controller.open(pr);
    const result = deferred<typeof report>();
    summarise.mockReturnValueOnce(result.promise);
    const pending = controller.pullReviews.value?.review(
      pr.number,
      "manual",
      scope,
    );
    const progress = summarise.mock.lastCall?.[7];
    expect.assert(progress);
    const render = () =>
      renderToString(
        createSSRApp({
          render: () =>
            h(PullDetails, { controller, chatOpen: false, tab: "overview" }),
        })
          .provide(apiKey, api)
          .use(pinia),
      );
    async function checkActions() {
      const html = await render();
      const cardStart = html.indexOf('class="hodges-report');
      const toolbar = html.slice(0, cardStart);
      const card = html.slice(cardStart);
      const bar = card.slice(0, card.indexOf("</fieldset>"));
      if (scope === "overview") {
        expect(toolbar).toMatch(
          /<button[^>]*aria-label="Conversations"[^>]*disabled/,
        );
        expect(toolbar).toMatch(
          /<button[^>]*aria-label="Review all files again: whole pull request"[^>]*disabled/,
        );
        expect(toolbar).not.toContain("Cancel review");
        expect(bar).toContain('aria-label="Cancel review: PR overview"');
        expect(bar).not.toContain("Ask Hodges");
      } else {
        expect(toolbar).not.toContain('aria-label="Conversations"');
        expect(toolbar).not.toContain("Review all files");
        expect(toolbar).toContain(
          'aria-label="Cancel review: whole pull request"',
        );
        expect(bar).not.toContain("Cancel review");
        expect(bar).not.toContain("Ask Hodges");
      }
    }
    try {
      await checkActions();
      progress({ kind: "synthesis", revision: "a", writing: true });
      await checkActions();
    } finally {
      result.resolve(report);
      await pending;
    }
    expect(await render()).toContain("Ask Hodges");
  },
);

it.each(["whole", "overview"] as const)(
  "shows a restart message instead of overview actions after cancelling a %s PR review",
  async (scope) => {
    const { controller, prefs, getDetails, summarise, api, pinia } = launch();
    prefs.autoSummarise = false;
    const file = {
      path: "a.ts",
      fingerprint: "saved",
      report: { ...report, findings: [] },
    };
    getDetails.mockResolvedValueOnce({
      ...data("a"),
      cached: { files: [file], pull: report },
    });
    await controller.open(pr);
    const render = () =>
      renderToString(
        createSSRApp({
          render: () =>
            h(PullDetails, { controller, chatOpen: false, tab: "overview" }),
        })
          .provide(apiKey, api)
          .use(pinia),
      );
    const pending = deferred<typeof report>();
    summarise.mockReturnValueOnce(pending.promise);
    const working = controller.pullReviews.value?.review(
      pr.number,
      "manual",
      scope,
    );
    if (scope === "whole")
      summarise.mock.lastCall?.[7]?.({
        kind: "file-done",
        revision: "a",
        file,
      });
    controller.cancelReview(pr.number);
    const html = await render();
    expect(html).toContain(
      'aria-label="Review all files again: whole pull request"',
    );
    const card = html.slice(html.indexOf('class="hodges-report'));
    expect(card).toContain(
      "Review cancelled. Choose <strong>Review all files again</strong> to restart.",
    );
    expect(card).not.toMatch(
      /Ask Hodges|Rewrite overview|Write overview|Only the wording changes/,
    );
    expect(controller.fileReviews.value?.completed.get(file.path)).toEqual(
      file,
    );
    pending.resolve(report);
    await working;
    expect(await render()).toContain("Review cancelled.");
    const updated = {
      ...report,
      revision: "a",
      summary: "Restarted PR overview.",
    };
    summarise.mockResolvedValueOnce(updated);
    await controller.pullReviews.value?.review(pr.number);
    const restarted = await render();
    expect(restarted).toContain(updated.summary);
    expect(restarted).toContain("Ask Hodges");
    expect(restarted).not.toContain("Review cancelled.");
  },
);

it("shows elapsed writing time on an overview rewrite, not while groups are still being prepared", async () => {
  const { controller, prefs, summarise, api, pinia } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  const result = deferred<typeof report>();
  summarise.mockReturnValueOnce(result.promise);
  const pending = controller.pullReviews.value?.review(
    pr.number,
    "manual",
    "overview",
  );
  const progress = summarise.mock.lastCall?.[7];
  expect.assert(progress);
  const render = () =>
    renderToString(
      createSSRApp({
        render: () =>
          h(PullDetails, { controller, chatOpen: false, tab: "overview" }),
      })
        .provide(apiKey, api)
        .use(pinia),
    );
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  try {
    progress({
      kind: "synthesis",
      revision: "a",
      groups: { completed: 3, total: 3 },
    });
    expect(await render()).not.toContain('role="timer"');
    progress({ kind: "synthesis", revision: "a", writing: true });
    vi.setSystemTime(Date.now() + 65_000);
    const html = await render();
    expect(html).toContain("writing the final PR overview");
    expect(html).toContain("3 of 3 groups ready");
    expect(html).toContain("1:05 elapsed");
    expect(html).toMatch(/<button[^>]*aria-label="Conversations"[^>]*disabled/);
    expect(html).toContain(
      "Conversations are unavailable while a review is in progress.",
    );
  } finally {
    result.resolve(report);
    await pending;
  }
  expect(await render()).not.toContain('role="timer"');
  expect(await render()).not.toMatch(
    /<button[^>]*aria-label="Conversations"[^>]*disabled/,
  );
});

it("renders matching files and group counts without changing the Files tab total", async () => {
  const { controller, prefs, getDetails, api, pinia } = launch();
  prefs.autoSummarise = false;
  const files = ["low.ts", "medium.md", "high.md"].map((path) => ({
    path,
    status: "modified",
  }));
  getDetails.mockResolvedValue({
    ...data("a"),
    files: { items: files, truncated: false },
    cached: {
      files: files.map(({ path }, i) => ({
        path,
        fingerprint: path,
        report: {
          ...report,
          findings: [],
          level: (["low", "medium", "risky"] as const)[i],
        },
      })),
    },
  });
  await controller.open(pr);
  const profile = useWorkspaceProfile(pinia);
  profile.settings.fileRiskFilters = [
    { url: repo, number: pr.number, filter: "medium+" },
  ];
  const render = () =>
    renderToString(
      createSSRApp({
        render: () =>
          h(PullDetails, { controller, chatOpen: false, tab: "files" }),
      })
        .provide(apiKey, api)
        .use(pinia),
    );
  function expectFilterCount(html: string, count: string) {
    const form = html.match(
      /<form\b[^>]*aria-label="File risk filter"[^>]*>([\s\S]*?)<\/form>/,
    )?.[1];
    expect.assert(form);
    const [label, firstDropdown] = form.split("<select", 2);
    expect(label).toContain("Matching files:");
    expect(label).toContain(count);
    expect(firstDropdown).toContain('aria-label="Risk match type"');
  }
  const html = await render();
  expectFilterCount(html, "2 of 3");
  expect(html).toContain('aria-label="Risk level"');
  expect(html).toMatch(/value="minimum" selected[^>]*>At least/);
  expect(html).toMatch(/value="medium\+" selected[^>]*>Medium/);
  expect(html).toContain("medium.md");
  expect(html).toContain("high.md");
  expect(html).not.toContain("low.ts");
  expect(html).not.toContain('aria-label="Code"');
  profile.settings.fileRiskFilters[0].filter = "dangerous";
  const empty = await render();
  expect(empty).not.toContain("No files match this risk filter.");
  expectFilterCount(empty, "0 of 3");
  expect(empty).toContain("All files");
});
