import { pullImageKey } from "@workspace/core/description-markdown";
import { afterEach, expect, it, vi } from "vitest";
import { HttpApiClient } from "../../../web/src/api/http";
import { app, connect, github, login } from "../fixtures/repository";

afterEach(() => vi.restoreAllMocks());

it.each(["discussion", "file"] as const)(
  "reopens a cached %s image only provisionally when the comment has been edited",
  async (scope) => {
    const api = app();
    const cookie = await login(api);
    const head = "b".repeat(40);
    const src = "screens/chart.gif";
    const markdown = `![Chart](${src})`;
    const createdAt = "2026-03-01T10:00:00Z";
    const note = { user: { login: "reader" }, created_at: createdAt };
    const comment = {
      id: scope === "file" ? "2" : "issue:2",
      ...(scope === "file" && { path: "view.ts" }),
      author: "reader",
      createdAt,
      body: markdown,
    };
    let body = `<img src="${src}" alt="Chart">`;
    const tags: (string | null)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const { pathname, searchParams } = new URL(String(input));
      if (pathname.endsWith("/pulls")) return Response.json([]);
      if (pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          head: { sha: head },
          base: { sha: "a".repeat(40) },
          body: markdown,
        });
      if (scope === "file" && pathname.endsWith("/pulls/7/comments"))
        return Response.json([
          {
            ...note,
            id: 1,
            subject_type: "line",
            commit_id: head,
            path: "view.ts",
            side: "RIGHT",
            line: 5,
            body: markdown,
          },
          { ...note, id: 2, in_reply_to_id: 1, body },
        ]);
      if (scope === "discussion" && pathname.endsWith("/issues/7/comments"))
        return Response.json([
          { ...note, id: 1, body: markdown },
          { ...note, id: 2, body },
        ]);
      if (scope === "discussion" && pathname.endsWith("/pulls/7/reviews"))
        return Response.json([]);
      expect(pathname).toBe("/repos/acme/reviews/contents/screens/chart.gif");
      expect(searchParams.get("ref")).toBe(head);
      const tag = new Headers(init?.headers).get("If-None-Match");
      tags.push(tag);
      return tag === '"chart"'
        ? new Response(null, { status: 304 })
        : new Response("GIF89a", { headers: { ETag: '"chart"' } });
    });
    await connect(api, cookie, { url: github, auth: "github" });
    const browser = new HttpApiClient(async (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Cookie", cookie);
      return api.request(String(path), { ...init, headers });
    });
    const cached = vi.fn();
    const read = () =>
      browser.getDescriptionImage(
        github,
        7,
        pullImageKey(src, comment),
        new AbortController().signal,
        false,
        cached,
      );
    const preview = await read();
    expect(preview).toBe("data:image/gif;base64,R0lGODlh");
    expect(cached).not.toHaveBeenCalled();
    expect(await read()).toBe(preview);
    expect(cached).toHaveBeenCalledWith(preview);
    body = "Image removed from this comment only.";
    await expect(read()).rejects.toThrow("no longer in this comment");
    expect(cached).toHaveBeenCalledTimes(2);
    await expect(read()).rejects.toThrow("no longer in this comment");
    expect(cached).toHaveBeenCalledTimes(2);
    expect(tags).toEqual([null, '"chart"']);
  },
);
