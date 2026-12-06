import { expect, it, onTestFinished, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { HttpApiClient } from "../../../web/src/api/http";
import { serverActivity } from "../../src/observability/activity";
import { app, connect, login } from "../fixtures/repository";
import { fixture, storageTestConfig } from "../fixtures/session-storage";

vi.setConfig(storageTestConfig);

it("shares an authorized commit across PRs and restores its paths from disk only on expansion", async () => {
  const host = fixture();
  const cookie = await login(host.api);
  const commit = "a".repeat(40),
    base = "b".repeat(40);
  const grant = {
    url: "https://github.com/acme/project",
    auth: "token",
    token: "private-pat",
  };
  let pathReads = 0,
    denied = false;
  const read = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const { pathname } = new URL(String(input));
      const pull = pathname.match(/\/pulls\/(7|8|9)$/);
      if (pull)
        return Response.json({
          number: Number(pull[1]),
          title: "Changes",
          head: { sha: commit },
          base: { sha: base },
        });
      if (pathname.endsWith(`/git/commits/${commit}`))
        return denied
          ? new Response(null, { status: 403 })
          : Response.json({ sha: commit });
      if (pathname.endsWith(`/commits/${commit}`)) {
        pathReads++;
        return Response.json({
          sha: commit,
          files: [{ filename: "commit-only.ts", status: "added" }],
        });
      }
      if (pathname.endsWith("/commits"))
        return Response.json([
          {
            sha: commit,
            commit: { message: "Change" },
            parents: pathname.endsWith("/9/commits") ? [{ sha: base }] : [],
          },
        ]);
      return Response.json([]);
    });
  onTestFinished(() => read.mockRestore());
  const client = new HttpApiClient(async (path, init) =>
    host.api.request(String(path), {
      ...init,
      headers: { Cookie: cookie },
    }),
  );
  const open = (n: number) => client.getPullDetails(grant.url, n);
  expect((await connect(host.api, cookie, grant)).ok).toBe(true);
  expect((await open(7)).commitFileCounts).toBeUndefined();
  await client.getCommitFiles(
    grant.url,
    7,
    commit,
    new AbortController().signal,
  );
  expect((await open(8)).commitFileCounts).toEqual({ [commit]: 1 });
  host.restart();
  const details = await open(7);
  expect(details.commitFileCounts).toEqual({ [commit]: 1 });
  expect(JSON.stringify(details)).not.toContain("commit-only.ts");
  const expand = () =>
    client.getCommitFiles(grant.url, 7, commit, new AbortController().signal);
  expect((await expand()).paths).toEqual(["commit-only.ts"]);
  expect(pathReads).toBe(1);
  denied = true;
  expect((await open(7)).commitFileCounts).toBeUndefined();
  await expect(expand()).rejects.toThrow("Contents: Read-only");
  // PR 9 compares this commit to its sole parent, so its empty file list is authoritative.
  expect((await open(9)).commitFileCounts).toEqual({ [commit]: 0 });
  denied = false;
  expect((await connect(host.api, cookie, grant)).ok).toBe(true);
  expect((await open(7)).commitFileCounts).toBeUndefined();
  expect(pathReads).toBe(1);
});

it("returns only paths from the selected commit across pages and requires the session's repository grant", async () => {
  const api = app();
  const cookie = await login(api);
  const url = "https://github.com/private-org/private-repo";
  const commit = "d".repeat(40),
    number = 874532;
  const records = captureActivity(serverActivity),
    web = captureActivity(webActivity);
  const read = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const target = new URL(String(input));
      if (target.pathname.endsWith(`/pulls/${number}`))
        return Response.json({
          number,
          head: { sha: "a".repeat(40) },
          base: { sha: "b".repeat(40) },
        });
      if (target.pathname.endsWith(`/pulls/${number}/commits`))
        return Response.json([
          { sha: commit, commit: { message: "private-message" } },
        ]);
      if (target.pathname.endsWith(`/commits/${commit}`)) {
        const first = target.searchParams.get("page") === "1";
        return Response.json(
          {
            sha: commit,
            files: [
              {
                filename: first ? "private-path.ts" : "removed.ts",
                patch: "+private-content",
                status: first ? "modified" : "removed",
              },
            ],
          },
          {
            headers: first ? { link: '<unused>; rel="next"' } : {},
          },
        );
      }
      if (target.pathname.endsWith("/pulls")) return Response.json([]);
      throw new Error("Unexpected provider read");
    });
  onTestFinished(() => read.mockRestore());
  expect(
    (await connect(api, cookie, { url, auth: "token", token: "private-pat" }))
      .ok,
  ).toBe(true);
  const client = (session: string) =>
    loggedWebClient(
      new HttpApiClient(async (path, init) =>
        api.request(String(path), { ...init, headers: { Cookie: session } }),
      ),
    );
  const signal = new AbortController().signal;
  await expect(
    client(await login(api)).getCommitFiles(url, number, commit, signal),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    client(cookie).getCommitFiles(url, number, "main", signal),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    client(cookie).getCommitFiles(url, number, commit, signal),
  ).resolves.toEqual({
    paths: ["private-path.ts", "removed.ts"],
    mayBeIncomplete: false,
  });
  expect(records.at(-1)).toMatchObject({
    action: "getCommitFiles",
    outcome: "completed",
  });
  expect(web.at(-1)).toMatchObject({
    action: "getCommitFiles",
    outcome: "completed",
  });
  expect(JSON.stringify([web, records])).not.toMatch(
    /private-|874532|d{40}|removed\.ts/,
  );
});
