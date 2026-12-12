import { expect, it, onTestFinished, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { apiKey } from "../../src/api/injection";
import PullDetails from "../../src/workspace/PullDetails.vue";
import { data, deferred, launch, pr, report } from "./fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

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
  expect(html).toContain("There are fourteen main changes to review.");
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
