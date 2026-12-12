import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { apiKey } from "../../src/api/injection";
import PullDetails from "../../src/workspace/PullDetails.vue";
import { data, launch, pr, report } from "./fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it("names an overview rewrite separately from a whole review on a reviewed PR", async () => {
  const { controller, prefs, getDetails, api, pinia } = launch();
  prefs.autoSummarise = false;
  getDetails.mockResolvedValueOnce({
    ...data("a"),
    cached: { files: [], pull: report },
  });
  await controller.open(pr);
  const app = createSSRApp({
    render: () =>
      h(PullDetails, { controller, chatOpen: false, tab: "overview" }),
  })
    .provide(apiKey, api)
    .use(pinia);
  const html = await renderToString(app);
  expect(html).toContain('aria-label="Rewrite overview: PR overview"');
  expect(html).toContain(
    'aria-label="Review all files again: whole pull request"',
  );
});
