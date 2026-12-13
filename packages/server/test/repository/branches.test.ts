import { StaleFileDiffError } from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { expect, it, onTestFinished, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { HttpApiClient } from "../../../web/src/api/http";
import { createApp } from "../../src/app/app";
import { serverActivity } from "../../src/observability/activity";
import { Sessions } from "../../src/sessions/sessions";
import { fileReport, report } from "../fixtures/review-flow";

const url = "https://github.com/private-org/private-repo";
const branch = "feature/private-branch";
const base = "a".repeat(40),
  head = "b".repeat(40);

function fixture() {
  const sessions = new Sessions();
  onTestFinished(() => sessions.close());
  const credentials = { mode: "github", token: "private-token" } as const;
  const cookie = sessions.create(credentials, undefined, [
    { url, auth: "github" },
  ]);
  const session = sessions.get(cookie);
  expect.assert(session);
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  // Give this signed-in session the SQLite scope supplied by a persisted host.
  Object.assign(session, { reviews: new ReviewCache(db.scope(cookie)) });
  const summariseFile = vi.fn(async () => fileReport);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull: async () => report,
    },
    { byokUrls: [] },
    sessions,
  );
  const client = (sessionId: string = cookie) =>
    loggedWebClient(
      new HttpApiClient(async (path, init) => {
        const headers = new Headers(init?.headers);
        headers.set("Cookie", `session=${sessionId}`);
        return api.request(String(path), {
          ...init,
          headers,
        });
      }),
    );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const target = new URL(String(input));
      const path = target.pathname;
      if (path.endsWith("/branches") && target.searchParams.get("page") === "2")
        return Response.json([{ name: branch }]);
      if (path.endsWith("/private-repo"))
        return Response.json({
          full_name: "private-org/private-repo",
          default_branch: "main",
        });
      for (const [name, sha] of [
        [branch, head],
        ["main", base],
      ])
        if (path.endsWith(`/git/ref/heads/${name}`))
          return Response.json({
            ref: `refs/heads/${name}`,
            object: { type: "commit", sha },
          });
      if (path.endsWith(`/compare/${base}...${head}`))
        return Response.json({
          base_commit: { sha: base },
          merge_base_commit: { sha: base },
          total_commits: 1,
          commits: [{ sha: head, commit: { message: "private-message" } }],
          files: [
            {
              filename: "private-file.ts",
              status: "added",
              patch: "@@ -0,0 +1 @@\n+privateData()",
            },
          ],
        });
      throw new Error("Unexpected provider URL");
    });
  onTestFinished(() => provider.mockRestore());
  return {
    api,
    client,
    sessions,
    session,
    cookie,
    credentials,
    summariseFile,
    provider,
  };
}

it("round-trips Azure's opaque branch cursor through the hosted client without following provider URLs", async () => {
  const host = fixture();
  const repo = "https://dev.azure.com/org/proj/_git/repo";
  const sessionId = host.sessions.create(host.credentials, undefined, [
    { url: repo, auth: "token", token: "private-repo-token" },
  ]);
  const cursor = "0/private+%=&";
  host.provider.mockImplementation(async (input) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://dev.azure.com");
    if (url.pathname.endsWith("/repositories/repo"))
      return Response.json({ defaultBranch: "refs/heads/main" });
    expect(url.pathname).toBe("/org/proj/_apis/git/repositories/repo/refs");
    expect(url.searchParams.get("filter")).toBe("heads/");
    const next = url.searchParams.get("continuationToken");
    if (next !== null) expect(next).toBe(cursor);
    return Response.json(
      { value: [{ name: `refs/heads/${next ? branch : "main"}` }] },
      { headers: next ? {} : { "x-ms-continuationtoken": cursor } },
    );
  });
  const api = host.client(sessionId);
  const signal = new AbortController().signal;
  const page = await api.listBranches(repo, 1, signal);
  expect.assert(page.cursor);
  await expect(api.listBranches(repo, page.cursor, signal)).resolves.toEqual({
    branches: [branch],
    defaultBranch: "main",
    more: false,
  });
});

it("uses the session grant for all branch operations, preserves stale errors and logs no branch evidence", async () => {
  const host = fixture();
  const web = captureActivity(webActivity),
    logs = captureActivity(serverActivity);
  const signal = new AbortController().signal;
  await expect(
    host.client("missing").listBranches(url, 2, signal),
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    host
      .client(host.sessions.create(host.credentials))
      .getBranchComparison(url, branch, signal),
  ).rejects.toMatchObject({ status: 403 });
  expect(host.provider).not.toHaveBeenCalled();
  const api = host.client();
  expect(await api.listBranches(url, 2, signal)).toMatchObject({
    branches: [branch],
  });
  const comparison = await api.getBranchComparison(url, branch, signal);
  expect(comparison.files.items[0].path).toBe("private-file.ts");
  const { revision } = comparison;
  const progress = vi.fn();
  await expect(
    api.reviewBranch(
      url,
      branch,
      "f".repeat(64),
      signal,
      undefined,
      undefined,
      undefined,
      progress,
    ),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(progress).not.toHaveBeenCalled();
  const review = `/api/repositories/branches/review?${new URLSearchParams({ url, branch, revision })}`;
  for (const endpoint of [review, review.replace("/review?", "/review-file?")])
    expect(
      (
        await host.api.request(endpoint, {
          method: "POST",
          headers: { Cookie: `session=${host.cookie}` },
          body: JSON.stringify({ patch: "+fake" }),
        })
      ).status,
    ).toBe(413);
  expect(
    (
      await host.api.request(`${review}&overviewOnly=private-spoof`, {
        method: "POST",
        headers: { Cookie: `session=${host.cookie}` },
      })
    ).status,
  ).toBe(400);
  expect(host.summariseFile).not.toHaveBeenCalled();
  const result = await api.reviewBranch(
    url,
    branch,
    revision,
    signal,
    "private-model",
    "short",
    undefined,
    progress,
  );
  expect(result.files.map(({ path }) => path)).toEqual(["private-file.ts"]);
  expect(host.summariseFile).toHaveBeenCalledWith(
    host.credentials,
    expect.objectContaining({ path: "private-file.ts" }),
    expect.any(AbortSignal),
    "private-model",
    "short",
    undefined,
  );
  expect(progress.mock.calls.map(([event]) => event.kind)).toContain(
    "file-done",
  );
  expect(
    progress.mock.calls.every(([event]) => event.revision === revision),
  ).toBe(true);
  const restored = await api.getBranchComparison(
    url,
    branch,
    signal,
    "private-model",
    "short",
  );
  expect(restored.cached).toMatchObject({
    files: [{ path: "private-file.ts" }],
    overview: result.overview,
  });
  const rewrite = await api.reviewBranch(
    url,
    branch,
    revision,
    signal,
    "private-model",
    "short",
    { overviewOnly: true },
    progress,
  );
  expect(rewrite.revision).toBe(revision);
  expect(host.summariseFile).toHaveBeenCalledTimes(1);
  await expect(
    api.reviewBranchFile(url, branch, revision, "private-unknown.ts", signal),
  ).rejects.toThrow();
  await expect(
    api.reviewBranchFile(
      url,
      branch,
      revision,
      "private-file.ts",
      signal,
      "private-model",
      "short",
    ),
  ).resolves.toMatchObject({
    path: "private-file.ts",
    fingerprint: expect.any(String),
    report: { findings: [] },
  });
  const other = host.client(
    host.sessions.create(host.credentials, undefined, [
      { url, auth: "github" },
    ]),
  );
  expect(
    (
      await other.getBranchComparison(
        url,
        branch,
        signal,
        "private-model",
        "short",
      )
    ).cached,
  ).toBeUndefined();
  for (const records of [logs, web]) {
    expect(
      records.filter((r) => r.outcome === "completed").map((r) => r.action),
    ).toEqual([
      "listBranches",
      "getBranchComparison",
      "reviewBranch",
      "getBranchComparison",
      "reviewBranchOverview",
      "reviewBranchFile",
      "getBranchComparison",
    ]);
    expect(JSON.stringify(records)).not.toMatch(
      /private-|privateData|a{40}|b{40}/,
    );
    expect(JSON.stringify(records)).not.toContain(revision);
  }
});

it("reserves shared review capacity, lets reads continue, and releases a cancelled branch review", async () => {
  const { client, session, summariseFile } = fixture();
  const api = client(),
    controller = new AbortController();
  const { revision } = await api.getBranchComparison(
    url,
    branch,
    controller.signal,
  );
  session.testingConnection = true;
  await expect(
    api.reviewBranch(url, branch, revision, controller.signal),
  ).rejects.toMatchObject({ status: 409 });
  session.testingConnection = false;
  let release!: () => void;
  summariseFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(fileReport);
      }),
  );
  const records = captureActivity(serverActivity);
  const progress = vi.fn();
  const pending = api.reviewBranch(
    url,
    branch,
    revision,
    controller.signal,
    undefined,
    undefined,
    undefined,
    progress,
  );
  const rejected = expect(pending).rejects.toMatchObject({
    name: "AbortError",
  });
  try {
    await vi.waitFor(() => expect(summariseFile).toHaveBeenCalledOnce());
    await vi.waitFor(() =>
      expect(
        progress.mock.calls.some(([event]) => event.kind === "file-start"),
      ).toBe(true),
    );
    expect(
      records.filter((r) => r.action === "reviewBranch").map((r) => r.outcome),
    ).toEqual(["started"]);
    expect(session.activeReviews).toBe(1);
    await expect(
      api.listBranches(url, 2, controller.signal),
    ).resolves.toMatchObject({ branches: [branch] });
  } finally {
    controller.abort();
    release?.();
  }
  await rejected;
  expect(session.activeReviews).toBe(0);
  expect(
    records.filter((r) => r.action === "reviewBranch").map((r) => r.outcome),
  ).toEqual(["started", "cancelled"]);
  expect(JSON.stringify(records)).not.toMatch(
    /private-|privateData|a{40}|b{40}/,
  );
});
