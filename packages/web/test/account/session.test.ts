import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "vue";
import { useSession } from "../../src/account/session";
import { HttpApiClient } from "../../src/api/http";
import { apiKey } from "../../src/api/injection";

function launch() {
  vi.useFakeTimers();
  const api = new HttpApiClient();
  const issue = vi.spyOn(api, "startGitHubSignIn").mockResolvedValue({
    userCode: "AAAA-BBBB",
    intervalSeconds: 5,
    expiresInSeconds: 60,
  });
  const check = vi.spyOn(api, "checkGitHubSignIn").mockResolvedValue(false);
  const status = vi.spyOn(api, "status").mockResolvedValue({ mode: "github" });
  const pinia = createPinia();
  createApp({}).provide(apiKey, api).use(pinia);
  return { session: useSession(pinia), api, issue, check, status };
}

afterEach(() => vi.useRealTimers());

it("keeps sign-in in progress after device approval until account confirmation settles", async () => {
  const { session, check, status, issue } = launch();
  session.status = { mode: "signed-out" };
  check.mockResolvedValueOnce(true);
  let rejectStatus!: (error: Error) => void;
  status.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectStatus = reject;
    }),
  );
  await session.startGitHubSignIn();
  await session.refresh();
  expect(status).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5000);
  expect(session.githubCode).toBeUndefined();
  expect(session.status.mode).toBe("signed-out");
  expect(session.progress).toBe("Finishing GitHub sign-in…");
  await session.startGitHubSignIn();
  expect(issue).toHaveBeenCalledOnce();
  rejectStatus(new Error("Could not check the account."));
  await vi.advanceTimersByTimeAsync(0);
  expect(session.progress).toBe("");
  expect(session.error).toBe("Could not check the account.");
  await session.startGitHubSignIn();
  expect(issue).toHaveBeenCalledTimes(2);
});

it("can cancel a reconnect without signing out and reloads the workspace after same-account approval", async () => {
  const { session, api, check, issue, status } = launch();
  const cancel = vi.spyOn(api, "cancelGitHubSignIn").mockResolvedValue();
  const signOut = vi.spyOn(api, "signOut");
  status.mockResolvedValue({ mode: "github", login: "same" });
  await session.refresh();
  await session.startGitHubSignIn(true);
  await session.cancelGitHubSignIn();
  expect(cancel).toHaveBeenCalledOnce();
  expect(signOut).not.toHaveBeenCalled();
  expect(session.githubReconnects).toBe(0);
  expect(session.status?.login).toBe("same");
  await session.startGitHubSignIn(true);
  check.mockResolvedValueOnce(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(issue).toHaveBeenCalledTimes(2);
  expect(session.githubReconnects).toBe(1);
  expect(session.githubCode).toBeUndefined();
});

it("shares one pending challenge and ignores a late poll from a replaced code", async () => {
  const { session, issue, check, status } = launch();
  await Promise.all([session.startGitHubSignIn(), session.startGitHubSignIn()]);
  await session.startGitHubSignIn();
  expect(issue).toHaveBeenCalledTimes(1);
  let release!: (approved: boolean) => void;
  check.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  await vi.advanceTimersByTimeAsync(5000);
  issue.mockResolvedValueOnce({
    userCode: "CCCC-DDDD",
    intervalSeconds: 5,
    expiresInSeconds: 60,
  });
  await session.startGitHubSignIn(true);
  release(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(status).not.toHaveBeenCalled();
  expect(session.currentGitHubCode()).toBe("CCCC-DDDD");
  check.mockResolvedValueOnce(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(session.githubCode).toBeUndefined();
  expect(session.status?.mode).toBe("github");
});

it("never offers an expired code after waking, even before the next timer runs", async () => {
  const { session, issue } = launch();
  await session.startGitHubSignIn();
  vi.setSystemTime(Date.now() + 61_000);
  expect(session.currentGitHubCode()).toBeUndefined();
  expect(session.githubPending).toBe(false);
  expect(session.error).toMatch(/expired/);
  await session.startGitHubSignIn();
  expect(issue).toHaveBeenCalledTimes(2);
  expect(session.error).toBe("");
});
