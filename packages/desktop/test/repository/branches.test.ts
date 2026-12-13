import { randomUUID } from "node:crypto";
import { type ActivityRecord, activityLog } from "@workspace/core/activity-log";
import {
  getBranchComparison,
  listBranches,
  reviewBranch,
} from "@workspace/core/branches";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";
import { expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { channels } from "../../src/ipc/channels";
import { trustedHandlers } from "../../src/ipc/main-handlers";
import type { DesktopRequests } from "../../src/ipc/requests";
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
vi.mock("@workspace/core/branches", () => ({
  getBranchComparison: vi.fn(),
  listBranches: vi.fn(),
  reviewBranch: vi.fn(),
}));

it("keeps branch reads and reviews in the trusted repository session and discards results after revocation", async () => {
  const credentials = { mode: "github", token: "private-token" } as const;
  const url = "https://github.com/private-org/private-repo",
    branch = "private-branch",
    revision = "a".repeat(64);
  const grant = { url, auth: "github" } as const;
  const engine = {
    listReviewModels: vi.fn(),
    summariseFile: vi.fn(),
    summarisePull: vi.fn(),
  };
  const profile = vi.fn(async () => ({ repositories: [grant], credentials }));
  const requests: DesktopRequests = { activeReviews: new Map() };
  const logs: ActivityRecord[] = [];
  let trusted = false;
  const { handleRepository } = trustedHandlers(
    activityLog("desktop", (r) => logs.push(r)),
    () => trusted,
  );
  const reset = registerRepositoryHandlers(
    handleRepository,
    {
      profile,
      read: async () => credentials,
      saveRepository: vi.fn(),
      removeRepository: vi.fn(),
    },
    engine,
    requests,
  );
  const invoke = (channel: string, input: object) => {
    const handler = ipc.handle.mock.calls.find(([key]) => key === channel)?.[1];
    expect.assert(handler);
    return handler({}, input);
  };
  const id = randomUUID();
  const input = {
    id,
    url,
    branch,
    revision,
    model: "private-model",
    length: "short",
    credentials: { token: "private-spoof" },
    grant: { url: "private-spoof" },
    files: ["private-spoof"],
    guidance: "private-spoof",
  };
  await expect(invoke(channels.reviewBranch, input)).resolves.toEqual({
    desktopError: "Access denied",
  });
  expect(profile).not.toHaveBeenCalled();
  trusted = true;
  await expect(
    invoke(channels.getBranchComparison, { ...input, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  expect(getBranchComparison).not.toHaveBeenCalled();
  requests.connectionTest = {
    id: randomUUID(),
    controller: new AbortController(),
  };
  await expect(invoke(channels.reviewBranch, input)).resolves.toMatchObject({
    error: expect.stringContaining("busy"),
  });
  expect(reviewBranch).not.toHaveBeenCalled();
  const page = { branches: [branch], defaultBranch: "main", more: false };
  vi.mocked(listBranches).mockResolvedValueOnce(page);
  await expect(
    invoke(channels.listBranches, { ...input, page: 2 }),
  ).resolves.toEqual({ value: page });
  expect(listBranches).toHaveBeenCalledWith(
    grant,
    credentials,
    2,
    expect.any(AbortSignal),
  );
  await invoke(channels.getBranchComparison, input);
  expect(getBranchComparison).toHaveBeenCalledWith(
    grant,
    credentials,
    branch,
    expect.any(AbortSignal),
  );
  requests.connectionTest = undefined;
  let release!: () => void;
  vi.mocked(reviewBranch).mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      revision,
      overview: {
        level: "low",
        scores: fixtureScores(1),
        summary: "Private summary.",
      },
      files: [],
    };
  });
  const pending = invoke(channels.reviewBranch, input);
  await vi.waitFor(() => expect(reviewBranch).toHaveBeenCalledOnce());
  expect(reviewBranch).toHaveBeenCalledWith(engine, {
    grant,
    credentials,
    branch,
    revision,
    model: input.model,
    length: input.length,
    guidance: undefined,
    signal: expect.any(AbortSignal),
    slots: expect.any(SessionReviewSlots),
  });
  const signal = vi.mocked(reviewBranch).mock.calls[0][1].signal;
  expect(requests.activeReviews.has(id)).toBe(true);
  reset();
  expect(signal.aborted).toBe(true);
  release();
  await expect(pending).resolves.toMatchObject({
    desktopError: "Could not generate the branch review.",
  });
  expect(requests.activeReviews.size).toBe(0);
  expect(logs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: "reviewBranch", outcome: "cancelled" }),
      expect.objectContaining({ action: "listBranches", outcome: "completed" }),
      expect.objectContaining({
        action: "getBranchComparison",
        outcome: "completed",
      }),
    ]),
  );
  expect(JSON.stringify(logs)).not.toMatch(/private-|a{64}/);
  expect(JSON.stringify(logs)).not.toContain(id);
});
