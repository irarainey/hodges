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
import {
  type CommandHandler,
  commandHandlers,
} from "../../src/ipc/command-handlers";
import { registerRepositoryHandlers } from "../../src/repository/handlers";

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
  const commands = new Map<string, CommandHandler>();
  const { handleRepository } = commandHandlers(
    activityLog("desktop", (r) => lines.push(diagnosticLine(r))),
    (key, fn) => commands.set(key, fn),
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
  const invoke = commands.get(channels.getInlineComments);
  expect.assert(invoke);
  const discussion = commands.get(channels.getPullComments);
  const owner = { trusted: () => trusted, send: vi.fn() };
  expect.assert(discussion);
  await expect(discussion(owner, request)).resolves.toEqual({
    desktopError: "Access denied",
  });
  await expect(invoke(owner, request)).resolves.toEqual({
    desktopError: "Access denied",
  });
  expect(profile).not.toHaveBeenCalled();
  trusted = true;
  await expect(
    discussion(owner, { ...request, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  expect(readPullComments).not.toHaveBeenCalled();
  vi.mocked(readPullComments).mockResolvedValueOnce([pullComment]);
  await expect(discussion(owner, request)).resolves.toEqual({
    value: [pullComment],
  });
  await expect(
    invoke(owner, { ...request, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  for (const invalid of [
    { number: 0 },
    { revision: "b".repeat(40) },
    { id: null },
  ]) {
    await expect(
      invoke(owner, { ...request, ...invalid }),
    ).resolves.toMatchObject({ error: expect.stringContaining("Invalid") });
  }
  expect(readInlineComments).not.toHaveBeenCalled();
  vi.mocked(readInlineComments).mockResolvedValueOnce([inlineComment]);
  await expect(invoke(owner, request)).resolves.toEqual({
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
  const pending = invoke(owner, request);
  await vi.waitFor(() => expect(readInlineComments).toHaveBeenCalledTimes(2));
  await expect(invoke(owner, request)).resolves.toMatchObject({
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
