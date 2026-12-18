import { randomUUID } from "node:crypto";
import { type ActivityRecord, activityLog } from "@workspace/core/activity-log";
import {
  generatePullDraft,
  getBranchHead,
  getBranchTarget,
  listBranches,
  openBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "@workspace/core/branches";
import type { BranchReview } from "@workspace/core/contracts";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { expect, it, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { channels } from "../../src/ipc/channels";
import {
  type CommandHandler,
  commandHandlers,
} from "../../src/ipc/command-handlers";
import type { DesktopRequests } from "../../src/ipc/requests";
import { registerRepositoryHandlers } from "../../src/repository/handlers";
import { createRepositorySession } from "../../src/repository/session";

vi.mock("@workspace/core/branches", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/core/branches")>()),
  generatePullDraft: vi.fn(),
  getBranchHead: vi.fn(),
  getBranchTarget: vi.fn(),
  openBranchComparison: vi.fn(),
  listBranches: vi.fn(),
  reviewBranch: vi.fn(),
  reviewBranchFile: vi.fn(),
}));

it("seeds a GitLab target after saving access and preserves an explicit choice made while the vault is saving", async () => {
  const credentials = { mode: "github", token: "fixture" } as const;
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const preferences = db.scope("preferences");
  const vault = {
    profile: async () => ({ repositories: [], credentials }),
    read: async () => credentials,
    saveRepository: vi.fn(async () => {}),
    removeRepository: vi.fn(),
  };
  const host = createRepositorySession(vault, undefined, preferences);
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      return Response.json(
        path.endsWith("/merge_requests")
          ? []
          : {
              path_with_namespace: decodeURIComponent(
                path.split("/").at(-1) ?? "",
              ),
              default_branch: "stable",
            },
      );
    });
  onTestFinished(() => provider.mockRestore());
  const first = {
    url: "https://gitlab.com/group/first",
    auth: "token",
    token: "fixture",
  } as const;
  await host.connect(first);
  expect(host.targetBranch(first.url)()).toBe("stable");
  const second = { ...first, url: "https://gitlab.com/group/second" };
  vault.saveRepository.mockImplementationOnce(async () => {
    workspacePreferences(preferences).update({
      changes: {
        repository: { action: "add", url: second.url },
        repositoryPreference: { url: second.url, defaultBranch: "staging" },
      },
    });
  });
  await host.connect(second);
  expect(host.targetBranch(second.url)()).toBe("staging");
});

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
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("desktop");
  const preferences = db.scope("preferences"),
    guidance = {
      general: "private-host-guidance",
      repository: "private-branch-guidance",
    };
  workspacePreferences(preferences).update({
    changes: {
      repository: { action: "add", url },
      repositoryPreference: {
        url,
        defaultBranch: "private-base",
        reviewGuidance: guidance.repository,
      },
      reviewGuidance: guidance.general,
    },
  });
  const logs: ActivityRecord[] = [];
  let trusted = false;
  const activity = activityLog("desktop", (r) => logs.push(r));
  const commands = new Map<string, CommandHandler>();
  const { handleRepository } = commandHandlers(activity, (key, fn) =>
    commands.set(key, fn),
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
    store,
    preferences,
    activity,
  );
  const send = vi.fn();
  const invoke = (channel: string, input: object) => {
    const handler = commands.get(channel);
    expect.assert(handler);
    return handler({ trusted: () => trusted, send }, input);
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
    store: "private-spoof",
    checkpoints: "private-spoof",
    guidance: "private-spoof",
    targetBranch: "private-spoof",
  };
  await expect(invoke(channels.reviewBranch, input)).resolves.toEqual({
    desktopError: "Access denied",
  });
  expect(profile).not.toHaveBeenCalled();
  trusted = true;
  await expect(
    invoke(channels.getBranchComparison, { ...input, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  expect(openBranchComparison).not.toHaveBeenCalled();
  await expect(
    invoke(channels.getBranchHead, { ...input, url: `${url}-other` }),
  ).resolves.toMatchObject({ reconnect: true });
  expect(getBranchHead).not.toHaveBeenCalled();
  requests.connectionTest = {
    id: randomUUID(),
    controller: new AbortController(),
  };
  await expect(invoke(channels.reviewBranch, input)).resolves.toMatchObject({
    error: expect.stringContaining("busy"),
  });
  expect(reviewBranch).not.toHaveBeenCalled();
  await expect(
    invoke(channels.generatePullDraft, input),
  ).resolves.toMatchObject({
    error: expect.stringContaining("busy"),
  });
  expect(generatePullDraft).not.toHaveBeenCalled();
  const head = "b".repeat(40);
  vi.mocked(getBranchHead).mockResolvedValueOnce({ head, mayRestore: false });
  await expect(invoke(channels.getBranchHead, input)).resolves.toEqual({
    value: { head, mayRestore: false },
  });
  expect(getBranchHead).toHaveBeenCalledWith(
    grant,
    credentials,
    branch,
    expect.any(AbortSignal),
    expect.any(Function),
    store,
  );
  expect(vi.mocked(getBranchHead).mock.lastCall?.[4]?.()).toBe("private-base");
  vi.mocked(getBranchTarget).mockResolvedValueOnce({
    name: "private-base",
    head,
  });
  await expect(invoke(channels.getBranchTarget, input)).resolves.toEqual({
    value: { name: "private-base", head },
  });
  expect(vi.mocked(getBranchTarget).mock.lastCall?.[3]?.()).toBe(
    "private-base",
  );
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
    expect.any(Function),
  );
  expect(vi.mocked(listBranches).mock.lastCall?.[4]?.()).toBe("private-base");
  await invoke(channels.getBranchComparison, input);
  const profileOptions = {
    model: input.model,
    length: input.length,
    guidance,
    targetBranch: expect.any(Function),
    store,
  };
  expect(openBranchComparison).toHaveBeenCalledWith(
    grant,
    credentials,
    branch,
    expect.any(AbortSignal),
    profileOptions,
  );
  expect(
    vi.mocked(openBranchComparison).mock.lastCall?.[4].targetBranch?.(),
  ).toBe("private-base");
  requests.connectionTest = undefined;
  const draft = {
    title: "Update private-title",
    bullets: ["Keep private-details."],
  };
  vi.mocked(generatePullDraft).mockResolvedValueOnce(draft);
  await expect(invoke(channels.generatePullDraft, input)).resolves.toEqual({
    value: draft,
  });
  expect(generatePullDraft).toHaveBeenCalledWith(
    engine,
    expect.objectContaining({
      ...profileOptions,
      grant,
      credentials,
      branch,
      revision,
      slots: expect.any(SessionReviewSlots),
    }),
  );
  await expect(
    invoke(channels.reviewBranch, { ...input, overviewOnly: "yes" }),
  ).resolves.toMatchObject({ error: expect.stringContaining("overview-only") });
  expect(reviewBranch).not.toHaveBeenCalled();
  const path = "private-file.ts";
  await invoke(channels.reviewBranchFile, {
    ...input,
    path,
    patch: "+private-fake",
  });
  expect(reviewBranchFile).toHaveBeenCalledWith(engine, {
    ...profileOptions,
    activity,
    grant,
    credentials,
    branch,
    revision,
    path,
    signal: expect.any(AbortSignal),
    slots: expect.any(SessionReviewSlots),
  });
  const event = { kind: "synthesis", revision } as const;
  const review = {
    revision,
    overview: {
      level: "low",
      scores: fixtureScores(1),
      summary: "Private summary.",
    },
    files: [],
  } satisfies BranchReview;
  vi.mocked(reviewBranch).mockImplementationOnce(async (_, request) => {
    await request.progress?.(event);
    return review;
  });
  await expect(
    invoke(channels.reviewBranch, {
      ...input,
      overviewOnly: true,
      stream: true,
    }),
  ).resolves.toEqual({ value: review });
  expect(vi.mocked(reviewBranch).mock.lastCall?.[1].overviewOnly).toBe(true);
  expect(send).toHaveBeenCalledExactlyOnceWith(channels.progress, id, event);
  let release!: () => void;
  vi.mocked(reviewBranch).mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return review;
  });
  const pending = invoke(channels.reviewBranch, input);
  await vi.waitFor(() => expect(reviewBranch).toHaveBeenCalledTimes(2));
  expect(reviewBranch).toHaveBeenCalledWith(engine, {
    ...profileOptions,
    checkpoints: expect.objectContaining({ overview: expect.any(Function) }),
    activity,
    grant,
    credentials,
    branch,
    revision,
    signal: expect.any(AbortSignal),
    slots: expect.any(SessionReviewSlots),
  });
  const signal = vi.mocked(reviewBranch).mock.calls[1][1].signal;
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
        action: "generatePullDraft",
        outcome: "completed",
      }),
      expect.objectContaining({
        action: "getBranchHead",
        outcome: "completed",
      }),
      expect.objectContaining({
        action: "reviewBranchFile",
        outcome: "completed",
      }),
      expect.objectContaining({
        action: "reviewBranchOverview",
        outcome: "completed",
      }),
      expect.objectContaining({
        action: "getBranchComparison",
        outcome: "completed",
      }),
    ]),
  );
  expect(JSON.stringify(logs)).not.toMatch(/private-|a{64}|b{40}/);
  expect(JSON.stringify(logs)).not.toContain(id);
});
