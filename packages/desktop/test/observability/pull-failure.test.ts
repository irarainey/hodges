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

it("keeps the Azure validation field in the desktop log when IPC returns a public error", async () => {
  const lines: string[] = [];
  const log = activityLog("desktop", (record) =>
    lines.push(diagnosticLine(record)),
  );
  const id = "00000000-0000-0000-0000-000000000007";
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      if (String(address).includes("/pullrequests/"))
        return Response.json({
          pullRequestId: 7,
          repository: { id },
          title: { private: "private-title" },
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
  });
  expect(lines).toHaveLength(2);
  expect(lines[1]).toMatch(
    /read PR details: failed.*unexpected-pr-details.*provider=azure-devops.*repositoryAuth=token.*account=byok-azure.*field=pull.title/,
  );
  expect(lines[1]).toContain("expected=string received=object");
  expect(lines.join("")).not.toContain("private-");
  expect(lines.join("")).not.toContain(id);
});
