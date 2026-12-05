import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import {
  inlineComment,
  pullComment,
  inlineCommentRevision as revision,
} from "../../../core/test/fixtures/inline-comment";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { HttpApiClient } from "../../../web/src/api/http";
import { serverActivity } from "../../src/observability/activity";
import { app, connect, login } from "../fixtures/repository";

vi.mock("@workspace/core/inline-comments", () => ({
  readInlineComments: vi.fn(),
  readPullComments: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(readInlineComments).mockReset();
  vi.mocked(readPullComments).mockReset();
});

const url = "https://github.com/private-org/private-repo";
const grant = { url, auth: "token", token: "private-pat" };
const number = 874532;

async function fixture() {
  const api = app();
  const cookie = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json([]),
  );
  expect((await connect(api, cookie, grant)).ok).toBe(true);
  const client = (session: string) =>
    loggedWebClient(
      new HttpApiClient(async (path, init) => {
        expect(init?.cache).toBe("no-store");
        const reply = await api.request(String(path), {
          ...init,
          headers: { Cookie: session },
        });
        expect(reply.headers.get("Cache-Control")).toBe("no-store");
        return reply;
      }),
    );
  return { api, cookie, client };
}

it("serves display-only comments for the session's grant and rejects malformed requests and replies", async () => {
  const hostRecords = captureActivity(serverActivity);
  const webRecords = captureActivity(webActivity);
  const { api, cookie, client } = await fixture();
  const signal = new AbortController().signal;
  const read = client(cookie);
  const other = client(await login(api));
  await expect(
    other.getInlineComments(url, number, revision, signal),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    read.getInlineComments(url, 0, revision, signal),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    read.getInlineComments(url, number, "b".repeat(40), signal),
  ).rejects.toMatchObject({ status: 400 });
  expect(readInlineComments).not.toHaveBeenCalled();
  vi.mocked(readInlineComments)
    .mockResolvedValueOnce([inlineComment])
    .mockResolvedValueOnce([{ ...inlineComment, line: 0 }]);
  await expect(
    read.getInlineComments(url, number, revision, signal),
  ).resolves.toEqual([inlineComment]);
  expect(readInlineComments).toHaveBeenCalledWith(
    grant,
    { mode: "github", token: "device-test-token" },
    number,
    revision,
    expect.any(AbortSignal),
  );
  await expect(
    read.getInlineComments(url, number, revision, signal),
  ).rejects.toThrow("couldn't read the file comments");
  expect(
    hostRecords
      .filter(
        (r) => r.action === "getInlineComments" && r.outcome !== "started",
      )
      .map((r) => r.outcome),
  ).toEqual(["denied", "failed", "failed", "completed", "completed"]);
  expect(webRecords.at(-1)).toMatchObject({
    action: "getInlineComments",
    outcome: "failed",
  });
  const logs = JSON.stringify([hostRecords, webRecords]);
  expect(logs).not.toMatch(
    /private-|874532|987632|device-test-token|a{40}|b{40}/,
  );
});

it("keeps the PR discussion private to the grant and rejects file comments in a general reply", async () => {
  const hostRecords = captureActivity(serverActivity);
  const { api, cookie, client } = await fixture();
  const signal = new AbortController().signal;
  await expect(
    client(await login(api)).getPullComments(url, number, signal),
  ).rejects.toMatchObject({ status: 403 });
  expect(readPullComments).not.toHaveBeenCalled();
  vi.mocked(readPullComments)
    .mockResolvedValueOnce([pullComment])
    .mockResolvedValueOnce([inlineComment]);
  await expect(
    client(cookie).getPullComments(url, number, signal),
  ).resolves.toEqual([pullComment]);
  await expect(
    client(cookie).getPullComments(url, number, signal),
  ).rejects.toThrow("couldn't read the discussion");
  expect(hostRecords.at(-1)).toMatchObject({
    action: "getPullComments",
    outcome: "completed",
  });
  expect(JSON.stringify(hostRecords)).not.toMatch(
    /private-|874532|987632|device-test-token/,
  );
});

it.each(["disconnect", "remove"])(
  "discards a late comment response on %s",
  async (action) => {
    const { api, cookie } = await fixture();
    const controller = new AbortController();
    let release!: () => void;
    vi.mocked(readInlineComments).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve([inlineComment]);
        }),
    );
    const result = api.request(
      `/api/repositories?${new URLSearchParams({ view: "inline-comments", url, pull: String(number), revision })}`,
      {
        headers: { Cookie: cookie },
        signal: controller.signal,
      },
    );
    await vi.waitFor(() => expect(readInlineComments).toHaveBeenCalledOnce());
    const signal = vi.mocked(readInlineComments).mock.calls[0][4];
    if (action === "disconnect") controller.abort();
    else
      await api.request(`/api/repositories?${new URLSearchParams({ url })}`, {
        method: "DELETE",
        headers: { Cookie: cookie },
      });
    expect(signal?.aborted).toBe(true);
    release();
    const response = await result;
    expect(response.ok).toBe(false);
    expect(await response.text()).not.toContain("private-");
  },
);
