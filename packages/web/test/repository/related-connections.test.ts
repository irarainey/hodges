import { defaultPreferences } from "@workspace/core/workspace-preferences";
import { createPinia, disposePinia } from "pinia";
import { expect, it, onTestFinished, vi } from "vitest";
import { createApp } from "vue";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { useSession } from "../../src/account/session";
import { loggedWebClient, webActivity } from "../../src/api/activity";
import { HttpApiClient } from "../../src/api/http";
import { apiKey } from "../../src/api/injection";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { useWorkspace } from "../../src/workspace/workspace";

const [first, second, third, denied, appGrant] = [
  "first",
  "second",
  "third",
  "denied",
  "app",
].map((name) => `https://github.com/private-owner/${name}`);
const otherOwner = "https://github.com/private-owner-two/repo";
const otherProvider = "https://gitlab.com/private-owner/repo";
const token = {
  url: first,
  auth: "token",
  token: "private-replacement",
} as const;

function setup(
  repositories = [
    first,
    denied,
    second,
    third,
    appGrant,
    otherOwner,
    otherProvider,
  ],
) {
  const saved = { ...defaultPreferences(), repositories };
  const api = new HttpApiClient();
  vi.spyOn(api, "getPreferences").mockResolvedValue(saved);
  vi.spyOn(api, "updatePreferences").mockResolvedValue(saved);
  const connect = vi
    .spyOn(api, "connectRepository")
    .mockImplementation(async ({ url }) => {
      if (url === denied) throw Error("private-access-error");
      return url;
    });
  const pinia = createPinia();
  createApp({}).provide(apiKey, loggedWebClient(api)).use(pinia);
  onTestFinished(() => disposePinia(pinia));
  const workspace = useWorkspace(pinia);
  const profile = useWorkspaceProfile(pinia);
  Object.assign(profile.settings, saved);
  profile.ready = true;
  const session = useSession(pinia);
  session.status = {
    mode: "github",
    connectedRepositories: [appGrant, third],
    tokenRepositories: [third],
  };
  const records = captureActivity(webActivity);
  return { workspace, session, connect, records, profile };
}

it("updates just the entered repository by default and checks only confirmed token targets on opt-in", async () => {
  const { workspace, connect, records, session, profile } = setup();
  const offered = workspace.relatedRepositories(token);
  expect(offered.map(({ url }) => url)).toEqual([denied, second, third]);
  await workspace.connectRepository(token);
  expect(connect).toHaveBeenCalledExactlyOnceWith(token);
  connect.mockClear();
  // The dialog showed a specific set, not any repository added before submission.
  profile.settings.repositories.push("https://github.com/private-owner/later");
  const result = await workspace.connectRepository(token, offered);
  expect(connect.mock.calls.map(([grant]) => grant)).toEqual([
    token,
    ...[denied, second, third].map((url) => ({
      ...token,
      url,
      expectedAccess: url === third ? "token" : "disconnected",
    })),
  ]);
  expect(result).toEqual({
    updated: [first, second, third],
    failed: [{ url: denied, message: "private-access-error" }],
  });
  expect(session.status?.connectedRepositories).not.toContain(denied);
  expect(records.at(-1)).toMatchObject({
    action: "reuseRepositoryToken",
    outcome: "failed",
  });
  expect(JSON.stringify(records)).not.toContain("private-");
  expect(JSON.stringify([profile.settings, session.status])).not.toContain(
    token.token,
  );
});

it("limits Azure updates to the same organisation, including across projects, even for a stale target list", async () => {
  const url = "https://dev.azure.com/one/project/_git/a";
  const same = "https://dev.azure.com/ONE/another/_git/b";
  const other = "https://dev.azure.com/one-more/project/_git/c";
  const { workspace, connect, session } = setup([url, same, other]);
  session.status = {
    mode: "github",
    connectedRepositories: [url, same, other],
    tokenRepositories: [url, same, other],
  };
  const change = { ...token, url };
  const offered = workspace.relatedRepositories(change);
  expect(offered).toEqual([{ url: same, expectedAccess: "token" }]);
  const result = await workspace.connectRepository(change, [
    ...offered,
    { url: other, expectedAccess: "token" },
  ]);
  expect(connect.mock.calls.map(([input]) => input.url)).toEqual([url, same]);
  expect(result.failed).toEqual([
    { url: other, message: "No longer eligible for this update." },
  ]);
});

it("reconnects only disconnected saved GitHub repositories with the same owner, continuing past an inaccessible one", async () => {
  const { workspace, connect, records } = setup();
  const result = await workspace.connectRepository({
    auth: "github",
    url: first,
  });
  expect(connect.mock.calls.map(([grant]) => grant)).toEqual([
    { auth: "github", url: first },
    { auth: "github", url: denied, expectedAccess: "disconnected" },
    { auth: "github", url: second, expectedAccess: "disconnected" },
  ]);
  expect(result.updated).toEqual([first, second]);
  expect(result.failed).toEqual([
    { url: denied, message: "private-access-error" },
  ]);
  expect(records.at(-1)).toMatchObject({
    action: "reconnectGitHubRepositories",
    outcome: "failed",
  });
  expect(JSON.stringify(records)).not.toContain("private-");
});

it("never tries the other repositories if the first check fails or the account changes", async () => {
  const { workspace, session, connect } = setup();
  const offered = workspace.relatedRepositories(token);
  connect.mockRejectedValueOnce(Error("Access denied"));
  await expect(workspace.connectRepository(token, offered)).rejects.toThrow(
    "Access denied",
  );
  expect(connect).toHaveBeenCalledTimes(1);
  connect.mockImplementationOnce(async ({ url }) => {
    session.status = { mode: "signed-out" };
    return url;
  });
  await expect(workspace.connectRepository(token, offered)).rejects.toThrow(
    "account changed",
  );
  expect(connect).toHaveBeenCalledTimes(2);
});
