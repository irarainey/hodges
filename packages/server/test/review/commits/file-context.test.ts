import { createHash } from "node:crypto";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { afterEach, expect, it, vi } from "vitest";
import { github } from "../../fixtures/repository";
import { fixture, parent, sha, signal } from "./fixture";

afterEach(() => vi.restoreAllMocks());

it("uses the reviewed blob as context without putting it in the preview or reusing it after access or content changes", async () => {
  const { client, summariseFile, summarisePull } = fixture(github);
  const path = "limit.ts";
  const patch = "@@ -1 +1 @@\n-const limit = 5;\n+const limit = 3;";
  let text = "const limit = 3;\n\nexport const allowed = n => n <= limit;\n";
  let denied = false;
  let head = sha;
  const blob = () =>
    createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex");
  const blobReads = vi.fn();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const { pathname } = new URL(String(address));
    if (pathname.endsWith("/pulls/7"))
      return Response.json({
        number: 7,
        title: "Limit",
        head: { sha: head },
        base: { sha: parent },
      });
    if (pathname.endsWith("/pulls/7/commits")) return Response.json([]);
    if (pathname.endsWith("/pulls/7/files"))
      return Response.json(
        head !== sha
          ? []
          : [
              { filename: path, status: "modified", patch, sha: blob() },
              {
                filename: "old.ts",
                status: "removed",
                patch: "@@ -1 +0,0 @@\n-export const old = 1;",
                sha: parent,
              },
            ],
      );
    if (pathname.endsWith(`/git/commits/${head}`))
      return denied
        ? new Response(null, { status: 403 })
        : Response.json({ sha: head });
    if (pathname.endsWith(`/git/blobs/${blob()}`)) {
      expect(new Headers(init?.headers).get("accept")).toBe(
        "application/vnd.github.raw+json",
      );
      blobReads();
      return denied ? new Response(null, { status: 403 }) : new Response(text);
    }
    throw new Error(`Unexpected fixture read: ${pathname}`);
  });
  const preview = await client.getFileChange(github, 7, path, signal());
  if (preview.kind !== "patch") throw Error("Expected a text patch");
  expect(preview).not.toHaveProperty("fileContext");
  expect(blobReads).not.toHaveBeenCalled();
  const selection = { path, fingerprint: preview.fingerprint };
  expect(
    await client.summarisePull(github, 7, signal(), selection),
  ).toMatchObject({ context: "whole-file" });
  expect(summariseFile.mock.lastCall?.[1]).toMatchObject({
    ...preview,
    fileContext: text,
  });
  const review = () => client.summarisePull(github, 7, signal());
  expect(await review()).toMatchObject({
    fileReviews: [
      expect.objectContaining({
        path,
        report: expect.objectContaining({ context: "whole-file" }),
      }),
      expect.objectContaining({
        path: "old.ts",
        report: expect.objectContaining({ context: "deleted" }),
      }),
    ],
  });
  expect(summarisePull.mock.lastCall?.[1].postChangeFiles).toEqual([
    { path, text },
  ]);
  expect(summariseFile).toHaveBeenCalledTimes(2);
  denied = true;
  const restored = await client.getPullDetails(github, 7);
  expect(restored.cached?.files.map((file) => file.path)).toEqual(["old.ts"]);
  expect(restored.cached?.pull).toBeUndefined();
  head = "c".repeat(40);
  expect((await client.getPullDetails(github, 7)).cached).toEqual({
    outdatedHead: sha,
    files: [],
  });
  head = sha;
  expect((await review()).coverage?.contextualFiles).toBeUndefined();
  expect(summarisePull.mock.lastCall?.[1]).not.toHaveProperty(
    "postChangeFiles",
  );
  expect(summariseFile).toHaveBeenCalledTimes(3);
  expect(summariseFile.mock.lastCall?.[1]).not.toHaveProperty("fileContext");
  denied = false;
  text += "// unchanged surrounding line\n";
  for (const progress of [undefined, vi.fn()])
    await expect(
      client.summarisePull(
        github,
        7,
        signal(),
        selection,
        undefined,
        undefined,
        undefined,
        progress,
      ),
    ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect((await review()).coverage?.contextualFiles).toBe(1);
  expect(summariseFile.mock.lastCall?.[1].fileContext).toBe(text);
  text += "x".repeat(30000);
  expect((await review()).coverage?.contextualFiles).toBeUndefined();
  expect(summariseFile.mock.lastCall?.[1]).not.toHaveProperty("fileContext");
});

it("skips excluded-only PRs and commits without a model call, even for files with text patches", async () => {
  const { client, summariseFile, summarisePull } = fixture(github);
  const files = [
    "icon.JPG",
    "icon.jpeg",
    "icon.png",
    "icon.gif",
    "icon.webp",
    "icon.SVG",
    "rows.csv",
    "rows.avro",
    "rows.parquet",
    "guide.pdf",
  ].map((filename) => ({
    filename,
    status: "added",
    patch: "+private fixture content",
  }));
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          title: "Assets",
          head: { sha },
          base: { sha: parent },
        });
      if (pathname.endsWith("/pulls/7/commits"))
        return Response.json([{ sha, commit: { message: "Assets" } }]);
      if (pathname.endsWith("/pulls/7/files")) return Response.json(files);
      if (pathname.endsWith(`/commits/${sha}`))
        return Response.json({ sha, commit: { message: "Assets" }, files });
      throw new Error(`Unexpected fixture read: ${pathname}`);
    });
  const details = await client.getPullDetails(github, 7);
  expect(details.files.items.map((f) => f.path)).toEqual(
    files.map((f) => f.filename),
  );
  for (const selection of [undefined, { commit: sha }]) {
    const progress = vi.fn();
    const result = await client.summarisePull(
      github,
      7,
      signal(),
      selection,
      undefined,
      undefined,
      { snapshot: details.snapshot },
      progress,
    );
    expect(result).toMatchObject({
      level: "unrated",
      coverage: { listed: 0, reviewed: 0, excludedFiles: files.length },
    });
    expect(progress.mock.calls.map(([event]) => event.kind)).toEqual([
      "files-listed",
    ]);
  }
  provider.mockClear();
  for (const { filename: path } of files)
    await expect(
      client.summarisePull(github, 7, signal(), {
        path,
        fingerprint: "f".repeat(64),
      }),
    ).rejects.toThrow("excluded from review");
  expect(provider).not.toHaveBeenCalled();
  expect(summariseFile).not.toHaveBeenCalled();
  expect(summarisePull).not.toHaveBeenCalled();
});
