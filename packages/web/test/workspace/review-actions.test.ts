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
});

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
  } finally {
    result.resolve(report);
    await pending;
  }
  expect(await render()).not.toContain('role="timer"');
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
