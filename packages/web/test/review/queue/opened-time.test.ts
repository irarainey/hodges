import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { HttpApiClient } from "../../../src/api/http";
import { apiKey } from "../../../src/api/injection";
import { useWorkspaceProfile } from "../../../src/preferences/workspace-profile";
import PullOpenedAt, {
  openedAgo,
} from "../../../src/review/queue/PullOpenedAt";

it("renders one preferred label with a machine-readable opening instant", async () => {
  const openedAt = Date.parse("2026-03-01T10:22:00Z");
  vi.spyOn(Date, "now").mockReturnValueOnce(openedAt + 2 * 3_600_000);
  const render = (format: "relative" | "date-time") => {
    const pinia = createPinia();
    const app = createSSRApp(() => h(PullOpenedAt, { openedAt }))
      .provide(apiKey, new HttpApiClient())
      .use(pinia);
    useWorkspaceProfile(pinia).settings.pullOpenedFormat = format;
    return renderToString(app);
  };
  try {
    expect(await render("relative")).toBe(
      '<time datetime="2026-03-01T10:22:00.000Z">Opened 2 hours ago</time>',
    );
    const local = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(openedAt);
    expect(await render("date-time")).toBe(
      `<time datetime="2026-03-01T10:22:00.000Z">Opened ${local}</time>`,
    );
  } finally {
    vi.restoreAllMocks();
  }
});

it("counts completed hours below a day, then completed 24-hour days", () => {
  const opened = Date.parse("2026-03-08T01:30:00-05:00");
  expect(
    [0, 0.99, 1, 23.99, 24, 47.99, 48].map((hours) =>
      openedAgo(opened, opened + hours * 3_600_000),
    ),
  ).toEqual([
    "less than an hour ago",
    "less than an hour ago",
    "1 hour ago",
    "23 hours ago",
    "1 day ago",
    "1 day ago",
    "2 days ago",
  ]);
});
