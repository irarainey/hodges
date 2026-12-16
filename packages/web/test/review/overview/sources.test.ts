import { type PullReport, reviewBudget } from "@workspace/core/contracts";
import { parsePullReport } from "@workspace/core/pull-report";
import { expect, it, onTestFinished, vi } from "vitest";
import { computed, createSSRApp, effectScope, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { synthesisePull } from "../../../../core/src/review/overview/synthesis";
import { captureActivity } from "../../../../core/test/fixtures/capture-activity";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { webActivity } from "../../../src/api/activity";
import { apiKey } from "../../../src/api/injection";
import ChangedFiles from "../../../src/review/files/ChangedFiles.vue";
import OverviewText from "../../../src/review/overview/OverviewText.vue";
import {
  createOverviewSourceNavigation,
  overviewSourceNavigation,
} from "../../../src/review/overview/source-navigation";
import { useWorkspace } from "../../../src/workspace/workspace";
import { launch, repo } from "../../workspace/fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

const text =
  "There are two main changes implemented in this PR.\n\n### Jobs resume after a restart\n- Checkpoints preserve progress.\n\n### Drafts can be exported\n- Saved drafts are included.";
const revision = "private-comparison";
const paths = ["private-worker.ts", "private-test.ts", "private-export.ts"];
function setup(files = paths) {
  const tab = ref("overview");
  const selected = ref<string>();
  const currentRevision = ref<string | undefined>(revision);
  const identity = ref(73466);
  const report = ref<Pick<PullReport, "sources">>({
    sources: {
      revision,
      sections: [{ paths: paths.slice(0, 2) }, { paths: paths.slice(2) }],
    },
  });
  const filter = ref("medium");
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const navigation = scope.run(() =>
    createOverviewSourceNavigation({
      identity: () => identity.value,
      revision: () => currentRevision.value,
      report: () => report.value,
      files: () => files.map((path) => ({ path })),
      describe: (path) =>
        path === paths[0]
          ? "Workers now reload their checkpoints. More detail."
          : undefined,
      tab,
      selected,
    }),
  );
  expect.assert(navigation);
  const shownFilter = computed(() =>
    navigation.revealAll.value ? "all" : filter.value,
  );
  const render = () =>
    renderToString(
      createSSRApp({
        render: () => {
          expect.assert(report.value.sources);
          return h(OverviewText, { text, sources: report.value.sources });
        },
      }).provide(overviewSourceNavigation, navigation),
    );
  return {
    tab,
    selected,
    report,
    currentRevision,
    identity,
    navigation,
    filter,
    shownFilter,
    render,
  };
}

it("defers source lists and excerpts until their disclosure opens", async () => {
  const { render, navigation } = setup();
  const describe = vi.spyOn(navigation, "describe");
  const html = await render();
  expect(html.match(/<details\b/g)).toHaveLength(2);
  expect(html).not.toMatch(/<details[^>]*\bopen(?:=|\s|>)/);
  expect(html.match(/<summary[^>]*><h3>/g)).toHaveLength(2);
  expect(html).toContain("Sources");
  expect(html).not.toContain("Supporting changed files");
  expect(html).not.toContain(paths[0]);
  expect(describe).not.toHaveBeenCalled();
  expect(html).not.toContain("<a ");
  expect(html).toContain("Jobs resume after a restart");
  expect(html).toMatch(
    /<\/details><div class="markdown-text markdown"><ul><li>Checkpoints preserve progress\.<\/li>/,
  );
  await navigation.open(paths[0], 0, revision);
  navigation.back();
  const expanded = await render();
  expect(expanded).toContain("Checkpoints preserve progress.");
  expect(expanded).toContain("Workers now reload their checkpoints.");
  expect(expanded).not.toContain("More detail.");
  expect(expanded).toContain('aria-label="Open changes in private-worker.ts"');
  expect(
    expanded.indexOf("Workers now reload their checkpoints."),
  ).toBeLessThan(expanded.indexOf(paths[0]));
  expect(expanded).not.toContain(paths[2]);
  expect(describe.mock.calls).toEqual([[paths[0]], [paths[1]]]);
});

it("offers sources after a single behaviour spanning multiple files without requiring a heading", async () => {
  const html = await renderToString(
    h(OverviewText, {
      text: "Jobs resume after a restart.",
      sources: { revision, sections: [{ paths }] },
    }),
  );
  expect(html).toContain("<p>Jobs resume after a restart.</p>");
  expect(html.indexOf("Sources")).toBeGreaterThan(html.indexOf("</p>"));
  expect(html).not.toContain(paths[0]);
});

it("shows Follow and the only reviewed block for an unheaded overview without model steps", async () => {
  const { navigation, report } = setup();
  const scores = fixtureScores(0);
  const summary = "Workers now reload their checkpoints.";
  const overview = await synthesisePull(
    {
      revision,
      title: "",
      description: "",
      files: { items: [], truncated: false },
      commits: { items: [], truncated: false },
    },
    [
      {
        path: paths[0],
        status: "modified",
        patch: "@@ -4 +4,2 @@\n-start\n+resume\n+continue",
        partial: false,
        review: { summary, scores, findings: [] },
      },
    ],
    async (evidence) =>
      parsePullReport(
        JSON.stringify({ summary, scores, changeCount: 1, outcomeRefs: [[0]] }),
        reviewBudget("whole PR"),
        "code",
        evidence,
      ),
    new AbortController().signal,
  );
  report.value = overview;
  expect.assert(overview.sources);
  navigation.returnSection.value = 0;
  const html = await renderToString(
    createSSRApp(OverviewText, {
      text: overview.summary,
      sources: overview.sources,
    }).provide(overviewSourceNavigation, navigation),
  );
  expect(html).toContain("Follow this change");
  expect(html).toContain("After 4–5");
  expect(html).toContain(paths[0]);
});

it("keeps a single path-only source actionable on an older review", async () => {
  const { navigation, render } = setup();
  navigation.returnSection.value = 1;
  const html = await render();
  expect(html).toContain("Follow this change");
  expect(html).toContain(paths[2]);
  expect(html).not.toContain("After ");
});

it.each(["path-only", "planned"])(
  "shows and follows code and configuration, then tests, then documentation for %s sources",
  async (kind) => {
    const files = [
      "tests/README.md",
      "tests/resume.py",
      "worker.yml",
      "worker.py",
      "CHANGELOG",
    ];
    const { report, navigation, render, selected } = setup(files);
    const steps =
      kind === "planned"
        ? files.slice(0, 3).map((path) => ({ path, label: `Review ${path}` }))
        : undefined;
    report.value.sources = {
      revision,
      sections: [{ paths: files, steps }, { paths: [files[3]] }],
    };
    navigation.returnSection.value = 0;
    const html = await render();
    const order = [files[2], files[3], files[1], files[0], files[4]];
    expect(
      Array.from(
        html.matchAll(/aria-label="Open changes in ([^"]+)"/g),
        (match) => match[1],
      ),
    ).toEqual(order);
    await navigation.open(order[0], 0, revision, {
      position: 0,
      action: "followOverviewChange",
    });
    expect(selected.value).toBe(order[0]);
    for (const path of order.slice(1)) {
      await navigation.move("next");
      expect(selected.value).toBe(path);
    }
    expect(navigation.current.value?.next).toBeUndefined();
  },
);

it("keeps test hunks in order after an unplanned code source without logging private data", async () => {
  const records = captureActivity(webActivity);
  const { report, navigation, selected, render, currentRevision } = setup();
  const steps = [
    { path: paths[1], label: "private <timeout> test", hunk: "@@ -1 +1,2 @@" },
    {
      path: paths[1],
      label: "Remove the early reset",
      hunk: "@@ -9,2 +8,0 @@",
    },
  ];
  report.value.sources = {
    revision,
    sections: [{ paths: paths.slice(0, 2), steps }, { paths: [paths[2]] }],
  };
  navigation.returnSection.value = 0;
  const html = await render();
  expect(html).toContain("Follow this change");
  expect(html).toContain("private &lt;timeout&gt; test");
  expect(html.indexOf("After 1–2")).toBeLessThan(html.indexOf("Before 9–10"));
  expect(html.indexOf(paths[0])).toBeLessThan(html.indexOf("After 1–2"));
  await navigation.open(paths[0], 0, revision, {
    position: 0,
    heading: "private change",
    action: "followOverviewChange",
  });
  expect(navigation.current.value?.previous).toBeUndefined();
  expect(navigation.takeSourceFocus(paths[0])).toBe(true);
  expect(navigation.current.value?.hunk).toBeUndefined();
  await navigation.move("next");
  expect(navigation.current.value).toMatchObject({
    ...steps[0],
    offset: 1,
    total: 3,
  });
  expect(selected.value).toBe(paths[1]);
  expect(navigation.takeSourceFocus(paths[1])).toBe(true);
  await navigation.move("next");
  expect(selected.value).toBe(paths[1]);
  expect(navigation.current.value?.next).toBeUndefined();
  expect(navigation.current.value?.hunk).toBe(steps[1].hunk);
  await navigation.move("previous");
  expect(navigation.current.value?.hunk).toBe(steps[0].hunk);
  currentRevision.value = "private-replacement";
  expect(navigation.current.value).toBeUndefined();
  expect(
    records
      .filter((record) => record.outcome === "completed")
      .map((record) => record.action),
  ).toEqual([
    "followOverviewChange",
    "nextOverviewSource",
    "nextOverviewSource",
    "previousOverviewSource",
  ]);
  expect(JSON.stringify(records)).not.toMatch(/private|timeout|@@|73466/);
});

it.each(["inline", "split"] as const)(
  "marks only the matching block of the displayed revision in %s layout",
  async (layout) => {
    const { api, pinia } = launch();
    useWorkspace(pinia).diffLayout = layout;
    const { report, navigation, selected } = setup();
    const path = paths[0];
    const hunk = "@@ -10,2 +12,3 @@";
    const steps = [
      { path, label: "Keep the checkpoint", hunk },
      { path, label: "Return the checkpoint", hunk, line: "+14" },
      { path, label: "Remove reset", hunk, line: "-11" },
      { path: paths[1], label: "Check recovery" },
    ];
    report.value.sources = {
      revision,
      sections: [{ paths: paths.slice(0, 2), steps }, { paths: [paths[2]] }],
    };
    await navigation.open(path, 0, revision);
    const files = paths.map((path) => ({ path, status: "modified" }));
    const render = (patch: string, displayedRevision = revision) =>
      renderToString(
        createSSRApp(ChangedFiles, {
          repository: repo,
          revision,
          files,
          rankedGroups: [
            { label: "Code", ranked: files.map((file) => ({ file })) },
          ],
          reviews: {
            previews: new Map([
              [
                path,
                {
                  path,
                  status: "modified",
                  kind: "patch",
                  patch,
                  revision: displayedRevision,
                  partial: false,
                },
              ],
            ]),
            stateFor: vi.fn(),
            visibleFile: vi.fn(),
            review: vi.fn(),
            cancel: vi.fn(),
          },
          riskFilter: "all",
          collapsedGroups: [],
          selected: selected.value,
        })
          .use(pinia)
          .provide(apiKey, api)
          .provide(overviewSourceNavigation, navigation),
      );
    const prefix = "@@ -1 +1 @@\n-first\n+other\n";
    const patch = `${prefix}${hunk} function save\n context\n-reset\n+keep\n+return`;
    const html = await render(patch);
    expect(html).toContain("Keep the checkpoint");
    expect(html).toContain("1 of 4");
    expect(html).toContain("Back to overview");
    expect(html.indexOf("source-block")).toBeGreaterThan(html.indexOf("other"));
    expect(html.match(/source-block/g)).toHaveLength(
      layout === "inline" ? 4 : 1,
    );
    expect(await render(prefix)).toContain(
      "This block is not in the displayed diff",
    );
    expect(await render(patch, "different")).not.toContain("source-block");
    await navigation.move("next");
    const added = await render(patch);
    expect(added).toContain("After 14");
    const marked = (html: string) => html.match(/<div[^>]*source-block[^>]*>/g);
    if (layout === "inline")
      expect(marked(added)).toEqual([
        expect.stringContaining('data-patch-row="7"'),
      ]);
    else expect(added).toContain('data-source-offset="40"');
    expect(await render(patch.replace("\n+return", ""))).toContain(
      "These lines are not in the displayed diff",
    );
    await navigation.move("next");
    const removed = await render(patch);
    expect(removed).toContain("Before 11");
    if (layout === "inline")
      expect(marked(removed)).toEqual([
        expect.stringContaining('data-patch-row="5"'),
      ]);
    else expect(removed).toContain('data-source-offset="20"');
  },
);

it("keeps the opening paragraph plain without shifting the following heading's sources", async () => {
  const { navigation, report } = setup();
  navigation.returnSection.value = 1;
  expect.assert(report.value.sources);
  const html = await renderToString(
    createSSRApp(OverviewText, {
      text: "Jobs resume after a restart.\n\n### Restoring `workerId`\n- Reload the saved checkpoint.",
      sources: report.value.sources,
    }).provide(overviewSourceNavigation, navigation),
  );
  expect(html).toContain("<p>Jobs resume after a restart.</p>");
  expect(html).toContain(paths[2]);
  expect(html).not.toContain(paths[0]);
  expect(html).toContain("Restoring <code>workerId</code>");
  expect(html.match(/<summary[^>]*><h3>/g)).toHaveLength(1);
  expect(html).toContain("<li>Reload the saved checkpoint.</li>");
});

it("opens a cited file, temporarily reveals filtered files and returns to the same source section without logging private values", async () => {
  const records = captureActivity(webActivity);
  const { navigation, tab, selected, filter, shownFilter, render } = setup();
  await navigation.open(paths[2], 1, revision);
  expect(tab.value).toBe("files");
  expect(selected.value).toBe(paths[2]);
  expect(shownFilter.value).toBe("all");
  expect(filter.value).toBe("medium");
  navigation.back();
  expect(tab.value).toBe("overview");
  expect(selected.value).toBeUndefined();
  expect(shownFilter.value).toBe("medium");
  expect(navigation.returnSection.value).toBe(1);
  const html = await render();
  expect(html).toMatch(/<details[^>]*data-source-section="1"[^>]* open/);
  expect(records.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["openOverviewSource", "started"],
    ["openOverviewSource", "completed"],
    ["returnToOverview", "started"],
    ["returnToOverview", "completed"],
  ]);
  expect(JSON.stringify(records)).not.toMatch(/private-|73466/);
});

it("shows Back to overview only in the header of a file opened from Sources", async () => {
  const { api, pinia } = launch();
  const { navigation, selected } = setup();
  const files = paths.map((path) => ({ path, status: "modified" }));
  const render = () =>
    renderToString(
      createSSRApp(ChangedFiles, {
        repository: repo,
        files,
        rankedGroups: [
          { label: "Code", ranked: files.map((file) => ({ file })) },
        ],
        reviews: {
          previews: new Map(),
          stateFor: vi.fn(),
          visibleFile: vi.fn(),
        },
        riskFilter: "all",
        collapsedGroups: [],
        selected: selected.value,
      })
        .use(pinia)
        .provide(apiKey, api)
        .provide(overviewSourceNavigation, navigation),
    );
  await navigation.open(paths[2], 1, revision);
  const html = await render();
  expect(html.match(/Back to overview/g)).toHaveLength(1);
  expect(html.indexOf("Back to overview")).toBeGreaterThan(
    html.indexOf(paths[2]),
  );
  expect(html.indexOf("Back to overview")).toBeLessThan(
    html.indexOf("<section"),
  );
  selected.value = paths[0];
  expect(await render()).not.toContain("Back to overview");
  await navigation.open(paths[2], 1, revision);
  selected.value = undefined;
  selected.value = paths[2];
  expect(await render()).not.toContain("Back to overview");
});

it("closes the cited file on returning via the Overview tab but keeps a manual selection", async () => {
  const { navigation, tab, selected } = setup();
  await navigation.open(paths[2], 1, revision);
  tab.value = "overview";
  tab.value = "files";
  expect(selected.value).toBeUndefined();
  tab.value = "overview";
  await navigation.open(paths[2], 1, revision);
  selected.value = paths[0];
  tab.value = "overview";
  tab.value = "files";
  expect(selected.value).toBe(paths[0]);
});

it("aligns only the cited row once, when the file list is ready", async () => {
  const { navigation, tab } = setup();
  await navigation.open(paths[2], 1, revision);
  expect(navigation.takeSourceFocus(paths[0])).toBe(false);
  expect(navigation.takeSourceFocus(paths[2])).toBe(true);
  expect(navigation.takeSourceFocus(paths[2])).toBe(false);
  navigation.back();
  await navigation.open(paths[2], 1, revision);
  tab.value = "commits";
  expect(navigation.takeSourceFocus(paths[2])).toBe(false);
});

it.each(["overview", "commits"])(
  "ends the temporary filter when leaving Files via %s",
  async (target) => {
    const { navigation, tab, shownFilter, filter, render } = setup();
    await navigation.open(paths[2], 1, revision);
    tab.value = target;
    expect(navigation.active.value).toBe(false);
    tab.value = "files";
    expect(shownFilter.value).toBe("medium");
    tab.value = "overview";
    expect(await render()).not.toContain("Supporting changed files");

    await navigation.open(paths[0], 0, revision);
    navigation.revealAll.value = false;
    filter.value = "high";
    navigation.back();
    expect(shownFilter.value).toBe("high");
    tab.value = "files";
    tab.value = "overview";
    expect(navigation.returnSection.value).toBeUndefined();
    expect(await render()).not.toContain("Supporting changed files");
  },
);

it("does not navigate to unlisted, uncited or newer files, and explains a mismatched comparison", async () => {
  const records = captureActivity(webActivity);
  const { navigation, tab, selected, currentRevision, render } = setup();
  for (const [path, section, sourceRevision] of [
    ["private-unlisted.ts", 0, revision],
    [paths[2], 0, revision],
    [paths[0], 0, "private-old-comparison"],
  ] as const)
    await navigation.open(path, section, sourceRevision);
  expect(tab.value).toBe("overview");
  expect(selected.value).toBeUndefined();
  currentRevision.value = "private-new-comparison";
  await navigation.open(paths[0], 0, revision);
  navigation.returnSection.value = 0;
  const html = await render();
  expect(html).toContain("These sources belong to an earlier comparison.");
  expect(html.match(/<button[^>]* disabled(?:\s|>)/g)).toHaveLength(2);
  expect(html).not.toContain("Workers now reload");
  expect(records.filter((record) => record.outcome === "denied")).toHaveLength(
    4,
  );
  expect(JSON.stringify(records)).not.toContain("private-");
});

it("clears source navigation when the repository request, comparison or overview changes", async () => {
  const state = setup();
  await state.navigation.open(paths[0], 0, revision);
  state.identity.value++;
  expect(state.navigation.active.value).toBe(false);
  expect(state.navigation.returnSection.value).toBeUndefined();
  await state.navigation.open(paths[0], 0, revision);
  state.currentRevision.value = "next";
  expect(state.navigation.active.value).toBe(false);
  state.currentRevision.value = revision;
  await state.navigation.open(paths[0], 0, revision);
  state.report.value = { sources: { revision, sections: [{ paths }] } };
  expect(state.navigation.active.value).toBe(false);
});

it("renders source paths and review excerpts as text, never as model-authored markup", async () => {
  const { navigation } = setup();
  navigation.returnSection.value = 0;
  vi.spyOn(navigation, "describe").mockReturnValue(
    "<img src=x onerror=alert(1)>",
  );
  const html = await renderToString(
    createSSRApp({
      render: () =>
        h(OverviewText, {
          text: "### Changes a workflow\n- Workers resume.",
          sources: {
            revision,
            sections: [{ paths: [paths[0], "<script>private.ts</script>"] }],
          },
        }),
    }).provide(overviewSourceNavigation, navigation),
  );
  expect(html).toContain("&lt;script&gt;private.ts&lt;/script&gt;");
  expect(html).toContain("This source is not in the displayed file list.");
  expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  expect(html).not.toMatch(/<(script|img)\b/);
});
