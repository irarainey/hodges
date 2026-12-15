import type { PullReport } from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { computed, createSSRApp, effectScope, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { captureActivity } from "../../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../../src/api/activity";
import { apiKey } from "../../../src/api/injection";
import ChangedFiles from "../../../src/review/files/ChangedFiles.vue";
import OverviewText from "../../../src/review/overview/OverviewText.vue";
import {
  createOverviewSourceNavigation,
  overviewSourceNavigation,
} from "../../../src/review/overview/source-navigation";
import { launch, repo } from "../../workspace/fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

const text =
  "There are two main changes implemented in this PR.\n\n### Jobs resume after a restart\n- Checkpoints preserve progress.\n\n### Drafts can be exported\n- Saved drafts are included.";
const revision = "private-comparison";
const paths = ["private-worker.ts", "private-test.ts", "private-export.ts"];
function setup() {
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
      files: () => paths.map((path) => ({ path })),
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

it("shows no source control for an overview without subheadings", async () => {
  const html = await renderToString(
    h(OverviewText, {
      text: "Jobs resume after a restart.",
      sources: { revision, sections: [{ paths }] },
    }),
  );
  expect(html).toContain("<p>Jobs resume after a restart.</p>");
  expect(html).not.toContain("<details");
  expect(html).not.toContain("Sources");
});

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
