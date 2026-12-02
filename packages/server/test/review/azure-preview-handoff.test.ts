import type { AnalysisEngine } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/app/app";
import { Sessions } from "../../src/sessions/sessions";
import { azure, fileRequest } from "../fixtures/repository";
import { fileReport } from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("reuses only live, authorized Azure review evidence without exposing whole-file context to the renderer", async () => {
  const sessions = new Sessions();
  const grant = {
    url: azure,
    auth: "token",
    token: "test-repo-token",
  } as const;
  const cookie = () =>
    `session=${sessions.create({ mode: "github", token: "fixture" }, undefined, [grant])}`;
  const owner = cookie(),
    other = cookie();
  const summariseFile = vi.fn<AnalysisEngine["summariseFile"]>(
    async () => fileReport,
  );
  const api = createApp(
    {
      summariseFile,
      summarisePull: vi.fn(),
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
    },
    { byokUrls: [] },
    sessions,
  );
  const id = "00000000-0000-0000-0000-000000000001";
  const base = "1".repeat(40),
    initialHead = "2".repeat(40);
  let head = initialHead,
    denyOriginal = false;
  const bodies: string[] = [],
    metadata: string[] = [];
  const path = "/current.ts",
    previous = "/original.ts";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    const route = url.pathname.split("/").at(-1);
    if (route === "Changes") return Response.json({ id });
    if (route === "7")
      return Response.json({
        pullRequestId: 7,
        repository: { id },
        lastMergeSourceCommit: { commitId: head },
      });
    if (route === "iterations")
      return Response.json({
        value: [
          {
            id: 2,
            sourceRefCommit: { commitId: head },
            commonRefCommit: { commitId: base },
          },
        ],
      });
    if (route === "changes")
      return Response.json({
        changeEntries: [
          {
            changeType: "edit, rename",
            item: { path },
            originalPath: previous,
          },
        ],
      });
    if (route !== "items") throw Error("Unexpected provider read");
    const version = url.searchParams.get("versionDescriptor.version");
    const item = url.searchParams.get("path");
    if (!item || version !== (item === previous ? base : head))
      throw Error("Unpinned item read");
    const body = url.searchParams.get("includeContent") === "true";
    (body ? bodies : metadata).push(item);
    if (denyOriginal && item === previous)
      return new Response(null, { status: 403 });
    return Response.json(
      body ? { content: `version ${version}\n` } : { objectId: version },
    );
  });
  const open = async () => (await fileRequest(api, owner, azure, path)).json();
  try {
    const preview = await open();
    expect(preview.kind).toBe("patch");
    expect(preview).not.toHaveProperty("fileContext");
    expect(bodies).toEqual([previous, path]);
    expect(
      (await fileRequest(api, other, azure, path, preview.fingerprint)).ok,
    ).toBe(true);
    expect(bodies).toHaveLength(4); // The other session has no prepared file.
    expect(
      (await fileRequest(api, owner, azure, path, preview.fingerprint)).ok,
    ).toBe(true);
    expect(metadata).toEqual([previous, path]);
    expect(bodies).toHaveLength(4);
    expect(summariseFile.mock.lastCall?.[1].fileContext).toBe(
      `version ${head}\n`,
    );
    await open();
    denyOriginal = true;
    expect(
      (await fileRequest(api, owner, azure, path, preview.fingerprint)).ok,
    ).toBe(false);
    expect(summariseFile).toHaveBeenCalledTimes(2);
    denyOriginal = false;
    await open();
    head = "3".repeat(40);
    expect(
      (await fileRequest(api, owner, azure, path, preview.fingerprint)).status,
    ).toBe(412);
    expect(summariseFile).toHaveBeenCalledTimes(2);
  } finally {
    sessions.close();
  }
});
