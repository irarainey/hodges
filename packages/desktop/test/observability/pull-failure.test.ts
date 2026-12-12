import { activityLog, diagnosticLine } from "@workspace/core/activity-log";
import { readPullDetails } from "@workspace/core/pull-details";
import { expect, it, onTestFinished, vi } from "vitest";
import { channels } from "../../src/ipc/channels";
import { trustedHandlers } from "../../src/ipc/main-handlers";

const ipc = vi.hoisted(() => ({
  handle:
    vi.fn<
      (
        channel: string,
        handler: (event: unknown, arg: unknown) => Promise<unknown>,
      ) => void
    >(),
}));
vi.mock("electron", () => ({ ipcMain: ipc }));

it.each([true, false])(
  "identifies which Azure change list contained a null path (iterations: %s)",
  async (supportsIterations) => {
    const lines: string[] = [];
    const log = activityLog("desktop", (record) =>
      lines.push(diagnosticLine(record)),
    );
    const id = "00000000-0000-0000-0000-000000000007";
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (address) => {
        const path = new URL(String(address)).pathname;
        const changes = [
          {
            item: { isFolder: true, path: "private-directory" },
            changeType: "add",
          },
          {
            item: {
              path: null,
              gitObjectType: supportsIterations ? "blob" : "private-item-type",
              objectId: "private-object-id",
            },
            originalPath: supportsIterations ? "private-old-path" : null,
            ...(supportsIterations
              ? {}
              : { sourceServerItem: "private-server-path" }),
            changeType: supportsIterations
              ? "rename, edit"
              : "edit, private-change",
          },
          { item: { path: "private-file" }, changeType: "delete" },
        ];
        if (path.endsWith("/iterations"))
          return Response.json({ value: [{ id: 1 }] });
        if (path.endsWith("/changes"))
          return Response.json({ changeEntries: changes });
        if (path.endsWith("/diffs/commits")) return Response.json({ changes });
        if (path.endsWith("/commits")) return Response.json({ value: [] });
        if (path.endsWith("/7"))
          return Response.json({
            pullRequestId: 7,
            repository: { id },
            title: "private-title",
            supportsIterations,
            lastMergeSourceCommit: { commitId: "private-source" },
            lastMergeTargetCommit: { commitId: "private-target" },
          });
        return Response.json({ id });
      });
    onTestFinished(() => fetch.mockRestore());
    trustedHandlers(log, () => true).handleRepository(
      channels.getPullDetails,
      "Cannot read PR",
      async () =>
        readPullDetails(
          {
            url: "https://dev.azure.com/private-org/private-project/_git/private-repo",
            auth: "token",
            token: "private-pat",
          },
          {
            mode: "byok",
            provider: "azure",
            baseUrl: "https://private-url.example",
            apiKey: "private-key",
            model: "private-deployment",
          },
          7,
        ),
    );
    const handle = ipc.handle.mock.lastCall?.[1];
    expect.assert(handle);
    await expect(handle({}, {})).resolves.toEqual({
      error: "The provider returned unexpected pull request details.",
      code: "HODGES-PR-INVALID-DETAILS",
    });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(
      /read PR details: failed.*unexpected-pr-details.*code=HODGES-PR-INVALID-DETAILS.*provider=azure-devops.*repositoryAuth=token.*account=byok-azure/,
    );
    expect(lines[1]).toContain("exception=PullDetailError");
    expect(lines[1]).toContain(
      "description=The provider returned unexpected pull request details.",
    );
    expect(lines[1]).toMatch(
      /raisedAt=packages\/core\/src\/pulls\/context\.ts:\d+/,
    );
    expect(lines[1]).toContain(
      `providerOperation=${supportsIterations ? "iteration-changes" : "commit-comparison"}`,
    );
    expect(lines[1]).toContain(
      "field=change.path expected=string received=null",
    );
    expect(lines[1]).toContain("changeInPage=2 changesInPage=3");
    expect(lines[1]).toContain(
      supportsIterations
        ? "changeType=edit,rename itemType=blob originalPath=present sourceServerItem=missing"
        : "changeType=unrecognized itemType=unrecognized originalPath=null sourceServerItem=present",
    );
    expect(lines[1]).not.toMatch(/providerStatus=| HTTP /);
    expect(lines.join("")).not.toContain("private-");
    expect(lines.join("")).not.toContain(id);
  },
);
