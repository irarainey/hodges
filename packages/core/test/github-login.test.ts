import { afterEach, expect, it, vi } from "vitest";
import { GitHubLogin } from "../src/github-login";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("only permits copying the displayed user code while its challenge is active", async () => {
  vi.useFakeTimers();
  const challenge = {
    user_code: "AAAA-BBBB",
    device_code: "private-device-code",
    expires_in: 60,
    interval: 5,
  };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(challenge));
  vi.stubGlobal("fetch", fetch);
  const login = await GitHubLogin.start("fixture");
  expect(login.userCodeForCopy("AAAA-BBBB")).toBe("AAAA-BBBB");
  for (const wrong of ["OLDER-CODE", challenge.device_code, undefined])
    expect(() => login.userCodeForCopy(wrong)).toThrow(/no longer current/);
  vi.advanceTimersByTime(60_000);
  expect(() => login.userCodeForCopy("AAAA-BBBB")).toThrow(/no longer current/);

  fetch
    .mockResolvedValueOnce(Response.json(challenge))
    .mockResolvedValueOnce(Response.json({ access_token: "fixture" }));
  const approved = await GitHubLogin.start("fixture");
  vi.advanceTimersByTime(5_000);
  await approved.check();
  expect(() => approved.userCodeForCopy("AAAA-BBBB")).toThrow(
    /no longer current/,
  );
});
