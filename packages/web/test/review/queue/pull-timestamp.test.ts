import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { HttpApiClient } from "../../../src/api/http";
import { apiKey } from "../../../src/api/injection";
import { useWorkspaceProfile } from "../../../src/preferences/workspace-profile";
import PullTimestamp, {
  timeAgo,
} from "../../../src/review/queue/PullTimestamp";

it("renders only the chosen PR timestamp in the saved format without substituting a missing update", async () => {
  const openedAt = Date.parse("2026-03-01T10:22:00Z");
  const updatedAt = openedAt + 10 * 60_000;
  vi.spyOn(Date, "now").mockReturnValue(openedAt + 14 * 60_000);
  const render = (
    format: "relative" | "date-time",
    source: "opened" | "updated",
    update?: number,
    headCommittedAt?: number,
    placeholder = false,
  ) => {
    const pinia = createPinia();
    const app = createSSRApp(() =>
      h(PullTimestamp, {
        pull: { openedAt, updatedAt: update, headCommittedAt },
        placeholder,
      }),
    )
      .provide(apiKey, new HttpApiClient())
      .use(pinia);
    const { settings } = useWorkspaceProfile(pinia);
    settings.pullOpenedFormat = format;
    settings.pullTimestamp = source;
    return renderToString(app);
  };
  try {
    expect(await render("relative", "opened", updatedAt)).toBe(
      '<time datetime="2026-03-01T10:22:00.000Z">Opened less than 20 minutes ago</time>',
    );
    expect(await render("relative", "updated", updatedAt, openedAt)).toBe(
      '<time datetime="2026-03-01T10:32:00.000Z">Updated less than 10 minutes ago</time>',
    );
    const local = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    expect(await render("date-time", "opened", updatedAt)).toBe(
      `<time datetime="2026-03-01T10:22:00.000Z">Opened ${local.format(openedAt)}</time>`,
    );
    expect(await render("date-time", "updated", updatedAt)).toBe(
      `<time datetime="2026-03-01T10:32:00.000Z">Updated ${local.format(updatedAt)}</time>`,
    );
    expect(await render("relative", "updated")).not.toContain("<time");
    expect(
      await render("relative", "updated", undefined, undefined, true),
    ).toBe('<span aria-hidden="true">—</span>');
    expect(await render("relative", "updated", undefined, updatedAt)).toBe(
      '<time datetime="2026-03-01T10:32:00.000Z">Latest commit less than 10 minutes ago</time>',
    );
  } finally {
    vi.restoreAllMocks();
  }
});

it("uses ten-minute upper bounds in the first hour, even if the opening clock is ahead", () => {
  const opened = Date.UTC(2026, 2, 1);
  expect(timeAgo(opened, opened - 600_000)).toBe("less than 10 minutes ago");
  for (const upper of [10, 20, 30, 40, 50, 60]) {
    const label = `less than ${upper} minutes ago`;
    expect(timeAgo(opened, opened + (upper - 10) * 60_000)).toBe(label);
    expect(timeAgo(opened, opened + upper * 60_000 - 1)).toBe(label);
  }
});

it("counts completed hours below a day, then completed 24-hour days", () => {
  const opened = Date.parse("2026-03-08T01:30:00-05:00");
  expect(
    [1, 23.99, 24, 47.99, 48].map((hours) =>
      timeAgo(opened, opened + hours * 3_600_000),
    ),
  ).toEqual([
    "1 hour ago",
    "23 hours ago",
    "1 day ago",
    "1 day ago",
    "2 days ago",
  ]);
});
