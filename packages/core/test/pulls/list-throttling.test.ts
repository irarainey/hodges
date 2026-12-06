import { afterEach, expect, it, vi } from "vitest";
import { readPullPage } from "../../src/pulls/list/read-page";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each([
  ["https://github.com/acme/project", "/pulls", 403],
  ["https://gitlab.com/acme/project", "/merge_requests", 429],
  ["https://dev.azure.com/acme/project/_git/repo", "/pullrequests", 429],
] as const)(
  "keeps listed rows and stops enrichment on the first throttle for %s",
  async (url, list, status) => {
    vi.useFakeTimers();
    const rows = Array.from({ length: 30 }, (_, i) => ({
      number: i + 1,
      iid: i + 1,
      pullRequestId: i + 1,
      title: `Change ${i + 1}`,
      head: { ref: "topic", sha: "a".repeat(40) },
      base: { ref: "main" },
      updated_at: "2026-01-01T00:00:00Z",
      sha: "a".repeat(40),
      source_branch: "topic",
      target_branch: "main",
      sourceRefName: "topic",
      targetRefName: "main",
    }));
    const throttled: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith("/repositories/repo"))
        return Response.json({ id: "00000000-0000-0000-0000-000000000001" });
      if (pathname.endsWith(list))
        return Response.json(list === "/pullrequests" ? { value: rows } : rows);
      throttled.push(pathname);
      return new Response(null, {
        status,
        headers: {
          "retry-after":
            list === "/merge_requests"
              ? new Date(Date.now() + 120_000).toUTCString()
              : "120",
          ...(status === 403 && {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(Date.now() / 1000 + 240),
          }),
        },
      });
    });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const page = await readPullPage(
      { url, auth: "token", token: "fixture" },
      { mode: "github", token: "fixture" },
      1,
    );
    expect(page.items.map((row) => row.number)).toEqual(
      rows.map((row) => row.number),
    );
    expect(page.retryAfterMs).toBe(status === 403 ? 240_000 : 120_000);
    expect(throttled.length).toBeGreaterThan(0);
    // Four workers may already be comparing two GitLab resources per row.
    expect(throttled.length).toBeLessThanOrEqual(
      list === "/merge_requests" ? 8 : 4,
    );
    expect(
      throttled.some((path) =>
        /\/(?:reviews|approvals|reviewers|threads)$/.test(path),
      ),
    ).toBe(false);
  },
);
