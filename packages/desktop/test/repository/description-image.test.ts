import { descriptionImageKey } from "@workspace/core/description-markdown";
import { expect, it, onTestFinished, vi } from "vitest";
import { channels } from "../../src/ipc/channels";
import type { RegisterRepositoryHandler } from "../../src/ipc/requests";
import { registerDisplayReads } from "../../src/repository/display-reads";
import { createRepositorySession } from "../../src/repository/session";

it("returns a previously read desktop preview before contacting the provider, but never after the grant is removed", async () => {
  const credentials = { mode: "github", token: "fixture" } as const;
  const grant = {
    url: "https://github.com/example/project",
    auth: "github",
  } as const;
  let connected = true;
  const session = createRepositorySession({
    profile: async () => ({
      credentials,
      repositories: connected ? [grant] : [],
    }),
    read: async () => credentials,
    saveRepository: vi.fn(),
    removeRepository: async () => {
      connected = false;
    },
  });
  let handler!: Parameters<RegisterRepositoryHandler>[2];
  registerDisplayReads(
    (channel, _, fn) => {
      if (channel === channels.getDescriptionImage) handler = fn;
    },
    session,
    { activeReviews: new Map() },
  );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      if (new URL(String(input)).pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          head: { sha: "a".repeat(40) },
          body: "![Chart](chart.gif)",
        });
      return new Headers(init?.headers).get("If-None-Match") === '"chart"'
        ? new Response(null, { status: 304 })
        : new Response("GIF89a", { headers: { ETag: '"chart"' } });
    });
  onTestFinished(() => {
    provider.mockRestore();
    session.reset();
  });
  const input = {
    url: grant.url,
    number: 7,
    key: descriptionImageKey("chart.gif"),
    id: crypto.randomUUID(),
  };
  const read = (cache: unknown) => handler({ ...input, cache }, vi.fn());
  const cold = await read("cached-first");
  expect(cold).toBe("data:image/gif;base64,R0lGODlh");
  provider.mockClear();
  const saved = await read("cached-first");
  expect(saved).toMatchObject({ cached: cold, tag: expect.any(String) });
  expect(provider).not.toHaveBeenCalled();
  expect.assert(saved && typeof saved === "object" && "tag" in saved);
  expect(await read({ tag: saved.tag })).toBeNull();
  expect(provider).toHaveBeenCalledTimes(2);
  await session.remove(grant.url);
  await expect(read("cached-first")).rejects.toThrow("Reconnect");
  expect(provider).toHaveBeenCalledTimes(2);
});
