import { RepositoryAccessError } from "@workspace/core/repositories";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { HttpApiClient } from "../../../web/src/api/http";
import { serverActivity } from "../../src/observability/activity";
import { app, connect, github, login } from "../fixtures/repository";
import { gate } from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it.each(["complete", "denied"] as const)(
  "streams authorised rows before comparison, then reports %s without another list read",
  async (outcome) => {
    const records = captureActivity(serverActivity);
    const host = app();
    const cookie = await login(host);
    const row = {
      number: 42,
      title: "private-title",
      body: "private-description",
      head: { ref: "topic", sha: "a".repeat(40) },
      base: { ref: "main" },
      updated_at: "2026-03-08T06:30:01Z",
    };
    const checking = gate();
    let lists = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/pulls")) {
        lists++;
        return Response.json([row]);
      }
      if (pathname.includes("/compare/")) {
        await checking.promise;
        return Response.json({ ahead_by: 3, behind_by: 2 });
      }
      if (pathname.endsWith("/pulls/42"))
        return outcome === "denied"
          ? new Response(null, { status: 403 })
          : Response.json({
              ...row,
              changed_files: 17,
              mergeable: true,
              comments: 2,
              review_comments: 0,
            });
      if (pathname === "/user") return Response.json({ id: 8 });
      return Response.json([]);
    });
    expect(
      (await connect(host, cookie, { url: github, auth: "github" })).ok,
    ).toBe(true);
    lists = 0;
    const client = new HttpApiClient(async (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Cookie", cookie);
      return host.request(String(path), { ...init, headers });
    });
    const preview = vi.fn();
    const pending = client.listPullRequests(
      github,
      1,
      undefined,
      undefined,
      undefined,
      preview,
    );
    const listOutcomes = () =>
      records
        .filter((e) => e.action === "listPullRequests")
        .map((e) => e.outcome);
    try {
      await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
      const first = preview.mock.calls[0][0];
      expect(first.items).toMatchObject([{ number: 42, title: row.title }]);
      expect(first.items[0]).not.toHaveProperty("comparison");
      expect(JSON.stringify(first)).not.toContain(row.body);
      expect(listOutcomes()).toEqual(["started"]);
    } finally {
      checking.resolve();
    }
    if (outcome === "denied")
      await expect(pending).rejects.toBeInstanceOf(RepositoryAccessError);
    else
      await expect(pending).resolves.toMatchObject({
        items: [
          {
            comparison: { ahead: 3, behind: 2 },
            changedFiles: { count: 17 },
            commentCount: 2,
          },
        ],
      });
    expect(lists).toBe(1);
    await vi.waitFor(() =>
      expect(listOutcomes()).toEqual([
        "started",
        outcome === "denied" ? "denied" : "completed",
      ]),
    );
    expect(JSON.stringify(records)).not.toMatch(/private-|device-test-token/);
  },
);
