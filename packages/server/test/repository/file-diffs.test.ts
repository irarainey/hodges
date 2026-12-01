import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/app/app";
import {
  app,
  connect,
  fileRequest,
  github,
  login,
  origin,
} from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
});

it("loads only the selected file's bounded patch and checks it again before calling the model", async () => {
  const unchanged = {
    score: 0,
    reason: "The edit does not change the guidance.",
  };
  const fileReport = {
    level: "ok",
    scores: {
      safety: unchanged,
      completeness: unchanged,
      clarity: unchanged,
    },
    summary: "Only the selected file changed.",
    findings: [],
  };
  const summariseFile = vi.fn().mockResolvedValue(fileReport);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile,
      combineFileSummaries: async () => ({ summary: fileReport.summary }),
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api),
    other = await login(api);
  const path = "docs/a & b#1.md";
  let patch = `@@ -1 +1,1501 @@\n-old\n+new\n${"+context\n".repeat(1500)}`;
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const url = new URL(String(address));
      if (url.pathname.endsWith("/pulls")) return Response.json([]);
      if (url.pathname.endsWith("/7"))
        return Response.json({ number: 7, title: "Other metadata" });
      if (!url.pathname.endsWith("/7/files"))
        throw new Error("Unexpected endpoint");
      if (url.searchParams.get("page") === "1")
        return Response.json(
          [
            {
              filename: "other",
              status: "added",
              patch: "+another file's private contents",
            },
          ],
          { headers: { link: '<unused>; rel="next"' } },
        );
      return Response.json([
        { filename: path, status: "modified", patch },
        { filename: "image.png", status: "added" },
      ]);
    });
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  provider.mockClear();
  expect((await fileRequest(api, other, github, path)).status).toBe(403);
  expect((await fileRequest(api, cookie, github, "")).status).toBe(400);
  expect(provider).not.toHaveBeenCalled();
  expect((await fileRequest(api, cookie, github, "not-listed")).status).toBe(
    412,
  );
  const preview = await (await fileRequest(api, cookie, github, path)).json();
  expect(preview).toMatchObject({
    kind: "patch",
    path,
    partial: true,
    patch: expect.stringContaining("-old\n+new"),
  });
  expect(preview.patch.length).toBeLessThan(patch.length);
  expect(
    await (await fileRequest(api, cookie, github, "image.png")).json(),
  ).toMatchObject({
    kind: "unavailable",
    reason: expect.stringContaining("no text diff"),
  });
  expect(
    (await fileRequest(api, cookie, github, "image.png", preview.fingerprint))
      .status,
  ).toBe(400);
  expect(
    (await fileRequest(api, other, github, path, preview.fingerprint)).status,
  ).toBe(403);
  expect(summariseFile).not.toHaveBeenCalled();
  const reviewed = await fileRequest(
    api,
    cookie,
    github,
    path,
    preview.fingerprint,
  );
  expect(reviewed.ok).toBe(true);
  expect(await reviewed.json()).toEqual({
    ...fileReport,
    reviewedChunks: 2,
    reviewedAt: expect.any(Number),
  });
  const { extra, displayComplete } = preview;
  expect(preview.patch + extra).toBe(patch);
  expect(displayComplete).toBe(true);
  expect(
    summariseFile.mock.calls.flatMap(([, part]) =>
      part.patch.split("\n").slice(1),
    ),
  ).toEqual(patch.trimEnd().split("\n").slice(1));
  expect(JSON.stringify(preview)).not.toMatch(
    /private contents|Other metadata/,
  );
  patch = "+newer revision";
  expect(
    (await fileRequest(api, cookie, github, path, preview.fingerprint)).status,
  ).toBe(412);
  expect(summariseFile).toHaveBeenCalledTimes(2);
});

it.each([undefined, "@@ -1 +1 @@\n-old"])(
  "reconstructs a missing or truncated GitHub lockfile patch against the merge base (%s)",
  async (patch) => {
    const api = app(),
      cookie = await login(api);
    const head = "1".repeat(40),
      base = "2".repeat(40),
      common = "3".repeat(40);
    const unchanged = "dependency: unchanged\n".repeat(14_000);
    const after = `${unchanged}version: 2\n`;
    const blob = createHash("sha1")
      .update(`blob ${after.length}\0${after}`)
      .digest("hex");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const url = new URL(String(address));
      if (url.pathname.endsWith("/pulls")) return Response.json([]);
      if (url.pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          head: { sha: head },
          base: { sha: base },
        });
      if (url.pathname.endsWith("/pulls/7/files"))
        return Response.json([
          {
            filename: "example.lock",
            status: "modified",
            sha: blob,
            patch,
            additions: 1,
            deletions: 1,
          },
        ]);
      if (url.pathname.endsWith(`/git/blobs/${blob}`))
        return new Response(after);
      if (url.pathname.endsWith(`/compare/${base}...${head}`))
        return Response.json({ merge_base_commit: { sha: common } });
      if (
        url.pathname.endsWith("/contents/example.lock") &&
        url.searchParams.get("ref") === common
      )
        return new Response(`${unchanged}version: 1\n`);
      throw new Error("Unexpected endpoint");
    });
    expect(
      (await connect(api, cookie, { url: github, auth: "github" })).ok,
    ).toBe(true);
    expect(
      await (await fileRequest(api, cookie, github, "example.lock")).json(),
    ).toMatchObject({
      kind: "patch",
      partial: false,
      patch: expect.stringContaining("-version: 1\n+version: 2"),
    });
  },
);
