import { randomUUID } from "node:crypto";
import { activityLog, diagnosticLine } from "@workspace/core/activity-log";
import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import { expect, it, vi } from "vitest";
import {
  inlineComment,
  inlineCommentRevision,
  pullComment,
} from "../../../core/test/fixtures/inline-comment";
import { channels } from "../../src/ipc/channels";
import { trustedHandlers } from "../../src/ipc/main-handlers";
import { registerRepositoryHandlers } from "../../src/repository/handlers";

const ipc = vi.hoisted(() => ({
  handle:
    vi.fn<
      (
        channel: string,
        handler: (event: unknown, input: unknown) => Promise<unknown>,
      ) => void
    >(),
}));
vi.mock("electron", () => ({ ipcMain: ipc }));
vi.mock("@workspace/core/inline-comments", () => ({
  readInlineComments: vi.fn(),
  readPullComments: vi.fn(),
}));

it("restricts inline comments to trusted, granted reads and discards results after revocation", async () => {
  const credentials = { mode: "github", token: "private-token" } as const;
  const url = "https://github.com/private-org/private-project";
  const grant = { url, auth: "token", token: "private-pat" } as const;
  const request = {
    url,
    number: 874532,
    revision: inlineCommentRevision,
    id: randomUUID(),
  };
  const lines: string[] = [];
  let trusted = false;
  const { handleRepository } = trustedHandlers(
    activityLog("desktop", (r) => lines.push(diagnosticLine(r))),
    () => trusted,
  );
  const profile = vi.fn(async () => ({ credentials, repositories: [grant] }));
  const reset = registerRepositoryHandlers(
    handleRepository,
    {
      profile,
      read: async () => credentials,
      removeRepository: vi.fn(),
      saveRepository: vi.fn(),
    },
    {
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull: vi.fn(),
    },
    { activeReviews: new Map() },
  );
  const invoke = ipc.handle.mock.calls.find(
    ([channel]) => channel === channels.getInlineComments,
  )?.[1];
  expect.assert(invoke);
  const discussion = ipc.handle.mock.calls.find(
    ([channel]) => channel === channels.getPullComments,
  )?.[1];
  expect.assert(discussion);
  await expect(discussion({}, request)).resolves.toEqual({
    desktopError: "Access denied",
  });
  await expect(invoke({}, request)).resolves.toEqual({
    desktopError: "Access denied",
  });
  expect(profile).not.toHaveBeenCalled();
  trusted = true;
  await expect(
    discussion({}, { ...request, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  expect(readPullComments).not.toHaveBeenCalled();
  vi.mocked(readPullComments).mockResolvedValueOnce([pullComment]);
  await expect(discussion({}, request)).resolves.toEqual({
    value: [pullComment],
  });
  await expect(
    invoke({}, { ...request, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  for (const invalid of [
    { number: 0 },
    { revision: "b".repeat(40) },
    { id: null },
  ]) {
    await expect(invoke({}, { ...request, ...invalid })).resolves.toMatchObject(
      { error: expect.stringContaining("Invalid") },
    );
  }
  expect(readInlineComments).not.toHaveBeenCalled();
  vi.mocked(readInlineComments).mockResolvedValueOnce([inlineComment]);
  await expect(invoke({}, request)).resolves.toEqual({
    value: [inlineComment],
  });
  expect(readInlineComments).toHaveBeenLastCalledWith(
    grant,
    credentials,
    request.number,
    request.revision,
    expect.any(AbortSignal),
  );
  let release!: () => void;
  vi.mocked(readInlineComments).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve([inlineComment]);
      }),
  );
  const pending = invoke({}, request);
  await vi.waitFor(() => expect(readInlineComments).toHaveBeenCalledTimes(2));
  await expect(invoke({}, request)).resolves.toMatchObject({
    error: expect.stringContaining("Duplicate"),
  });
  const signal = vi.mocked(readInlineComments).mock.calls[1][4];
  reset();
  expect(signal?.aborted).toBe(true);
  release();
  await expect(pending).resolves.toMatchObject({
    desktopError: "Could not load inline comments.",
  });
  const logs = lines.join("");
  expect(logs).toContain("read PR inline comments: cancelled");
  expect(logs).toContain("read PR inline comments: completed");
  expect(logs).toContain("read PR discussion: completed");
  expect(logs).not.toMatch(/private-|874532|987632|a{40}|b{40}/);
  expect(logs).not.toContain(request.id);
});
