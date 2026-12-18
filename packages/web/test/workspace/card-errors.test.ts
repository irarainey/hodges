import { RepositoryAccessError } from "@workspace/core/repositories";
import { assert, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick, type VNode } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { apiKey } from "../../src/api/injection";
import BranchCard from "../../src/branches/BranchCard.vue";
import BranchDetails from "../../src/branches/BranchDetails.vue";
import { branchFileReviews } from "../../src/branches/branch-file-list";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import RepositoryError from "../../src/repository/RepositoryError.vue";
import RepositoryErrorCard from "../../src/repository/RepositoryErrorCard.vue";
import PullQueueRow from "../../src/review/queue/PullQueueRow.vue";
import PullDetails from "../../src/workspace/PullDetails.vue";
import PullList from "../../src/workspace/PullList.vue";
import PullWorkspace from "../../src/workspace/PullWorkspace.vue";
import { useWorkspace } from "../../src/workspace/workspace";
import { launch, pr, repo } from "./fixture";

const error =
  "Azure DevOps could not find this resource or this credential cannot see it (HTTP 404). Check the repository URL, credential scope and repository permissions.";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

function rendering(fixture: ReturnType<typeof launch>) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/setup", component: { render: () => null } }],
  });
  const app = (node: VNode) =>
    createSSRApp({ render: () => node })
      .provide(apiKey, fixture.api)
      .use(fixture.pinia)
      .use(router);
  return {
    app,
    render: (node: VNode) => renderToString(app(node)),
    reconnect: router
      .resolve({
        path: "/setup",
        query: { step: "repositories", repository: repo },
      })
      .href.replaceAll("&", "&amp;"),
  };
}

function expectErrorCard(html: string, title: string) {
  const card = html.match(/<li\b[^>]*>[\s\S]*?<\/li>/)?.[0] ?? "";
  expect(card).toContain(`>${title}</strong>`);
  expect(card).toContain(`title="${error}"`);
  expect(card).toContain(
    'role="alert" class="notice">Unavailable. Open for details.</span>',
  );
  expect(card.match(/<button\b/g)).toHaveLength(1);
  expect(card).toMatch(
    /<button[^>]*aria-pressed="(?:true|false)"[^>]*>[\s\S]*Open for details\.[\s\S]*<\/button>/,
  );
  expect(card).not.toMatch(/data-slot="button"|Actions for|aria-haspopup/);
}

it.each(["branch", "pull"] as const)(
  "renders an unavailable %s as one clickable card without separate actions",
  async (kind) => {
    const { api, controller, pinia } = launch();
    const html = await renderToString(
      createSSRApp({
        render: () =>
          kind === "branch"
            ? h(BranchCard, {
                name: "topic",
                selected: false,
                saving: false,
                card: {
                  ...controller.branches.card("topic"),
                  error,
                  status: "Comparison unavailable",
                },
              })
            : h(PullQueueRow, {
                repository: repo,
                pr,
                assessment: { replacingOutdated: false },
                selected: false,
                newComments: false,
                refreshing: false,
                refreshDisabled: false,
                readError: error,
              }),
      })
        .provide(apiKey, api)
        .use(pinia),
    );

    expectErrorCard(html, kind === "branch" ? "topic" : pr.title);
  },
);

it.each([true, false])(
  "keeps list errors short and shows diagnostics and recovery in the detail pane (access error: %s)",
  async (access) => {
    const fixture = launch(async () => {
      throw access ? new RepositoryAccessError(error) : new Error(error);
    });
    const { controller } = fixture;
    await vi.waitFor(() =>
      expect(controller.pullQueue.value?.error.value?.message).toBe(error),
    );
    const { render, reconnect } = rendering(fixture);
    const list = await render(h(PullList, { controller }));
    expectErrorCard(list, "Pull requests");
    expect(list).not.toContain(`>${error}<`);
    expect(list).not.toContain("Reconnect repository");
    expect(list).not.toContain("Retry refresh");
    const pane = await render(
      h(PullDetails, { controller, tab: "overview", chatOpen: false }),
    );
    expect(pane).toContain('class="pr-heading"');
    expect(pane).toContain(">Pull requests</h2>");
    expect(pane).not.toMatch(/class="branches"|review-tabs/);
    expect(pane).toContain(`<p role="alert">${error}</p>`);
    expect(pane).toContain("Reconnect repository");
    expect(pane).toContain(reconnect);
    expect(pane).toContain("Retry refresh");
  },
);

it.each(["branch", "pull"] as const)(
  "shows the full %s read failure and the same reconnect action in its pane",
  async (kind) => {
    const fixture = launch();
    const { controller, api, getDetails, prefs } = fixture;
    prefs.autoSummarise = false;
    let node: VNode;
    if (kind === "branch") {
      vi.spyOn(api, "getBranchHead").mockResolvedValue({
        head: "a".repeat(40),
        mayRestore: false,
      });
      vi.spyOn(api, "getBranchComparison").mockRejectedValue(
        new RepositoryAccessError(error),
      );
      useWorkspaceProfile(fixture.pinia).settings.selectedBranches = {
        [repo]: ["topic"],
      };
      await controller.branches.open("topic");
      node = h(BranchDetails, {
        controller: controller.branches,
        fileReviews: branchFileReviews(controller.branches),
        narrow: false,
        chatOpen: false,
      });
    } else {
      getDetails.mockRejectedValue(new RepositoryAccessError(error));
      await controller.open(pr);
      node = h(PullDetails, { controller, tab: "overview", chatOpen: false });
    }
    const { app, reconnect } = rendering(fixture);
    let retry: (() => void) | undefined;
    const pane = await renderToString(
      app(node).mixin({
        created() {
          if (this.$.type === RepositoryError)
            retry = () => this.$emit("retry");
        },
      }),
    );
    expect(pane).toContain('class="pr-heading"');
    expect(pane).not.toMatch(/class="branches"|review-tabs/);
    expect(pane).toContain(`<p role="alert">${error}</p>`);
    expect(pane).toContain("Reconnect repository");
    expect(pane).toContain(reconnect);
    expect(pane).toContain("Retry refresh");
    assert.isDefined(retry);
    retry();
    expect(
      kind === "branch" ? api.getBranchComparison : getDetails,
    ).toHaveBeenCalledTimes(2);
  },
);

it("keeps a failed individual PR refresh diagnostic in the PR pane", async () => {
  const fixture = launch();
  const { controller, api, prefs } = fixture;
  prefs.autoSummarise = false;
  await vi.waitFor(() =>
    expect(controller.pullQueue.value?.busy.value).toBeUndefined(),
  );
  vi.mocked(api.getOpenPull).mockRejectedValue(
    new RepositoryAccessError(error),
  );
  await controller.pullQueue.value?.refresh(pr.number);
  await controller.open(pr);
  const { render } = rendering(fixture);
  const list = await render(h(PullList, { controller }));
  expectErrorCard(list, pr.title);
  expect(list.match(/<li\b/g)).toHaveLength(1);
  expect(list).toContain('aria-pressed="true"');
  const pane = await render(
    h(PullDetails, { controller, tab: "overview", chatOpen: false }),
  );
  expect(pane).toContain(`<p role="alert">${error}</p>`);
  expect(pane).toContain("Reconnect repository");
});

it("opens list error details from the sidebar without logging private values", async () => {
  const fixture = launch(async () => {
    throw new RepositoryAccessError(`${error} private-diagnostic-value`);
  });
  const { controller, pinia, prefs } = fixture;
  prefs.autoSummarise = false;
  await controller.open({ ...pr, title: "private-review-title" });
  await vi.waitFor(() =>
    expect(controller.pullQueue.value?.error.value).toBeDefined(),
  );
  let openError: (() => void) | undefined;
  const { app, render } = rendering(fixture);
  await renderToString(
    app(h(PullWorkspace, { controller })).mixin({
      created() {
        if (this.$.type === RepositoryErrorCard)
          openError = () => this.$emit("open");
      },
    }),
  );
  const records = captureActivity(webActivity);
  assert.isDefined(openError);
  openError();
  await nextTick();
  await nextTick();
  expect(controller.selected.value).toBeUndefined();
  expect(controller.branches.selected.value).toBeUndefined();
  expect(useWorkspace(pinia).mobileQueueVisible).toBe(false);
  const pane = await render(
    h(PullDetails, { controller, tab: "overview", chatOpen: false }),
  );
  expect(pane).toContain("private-diagnostic-value");
  expect(pane).toContain("Reconnect repository");
  expect(records.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["openRepositoryError", "started"],
    ["openRepositoryError", "completed"],
  ]);
  expect(JSON.stringify(records)).not.toContain("private-");
  expect(JSON.stringify(records)).not.toContain(repo);
  expect(JSON.stringify(records)).not.toContain(error);
});
