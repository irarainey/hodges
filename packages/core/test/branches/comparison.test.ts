import { afterEach, expect, it, vi } from "vitest";
import {
  getBranchComparison,
  listBranches,
  reviewBranch,
} from "../../src/branches/review";
import type { PullAssessments } from "../../src/contracts/analysis-engine";
import { StaleFileDiffError } from "../../src/repository/errors";
import { SessionReviewSlots } from "../../src/review/scheduler";
import { fixtureScores } from "../fixtures/risk-scores";

const root = "https://api.github.com/repos/acme/private";
const grant = {
  url: "https://github.com/acme/private",
  auth: "token",
  token: "private-fixture-token",
} as const;
const credentials = { mode: "github", token: "unused-model-token" } as const;
const branch = "feature/docs#1";
const head = "a".repeat(40);
const base = "b".repeat(40);
const ancestor = "c".repeat(40);
const signal = new AbortController().signal;
const data = () => ({
  base_commit: { sha: base },
  merge_base_commit: { sha: ancestor },
  total_commits: 1,
  commits: [
    {
      sha: head,
      commit: { message: "Add draft recovery\n\nPrivate commit details." },
    },
  ],
  files: [
    {
      filename: "draft.ts",
      status: "modified",
      patch: "@@ -1 +1 @@\n-old\n+new",
      additions: 1,
      deletions: 1,
    },
    {
      filename: "huge.ts",
      status: "added",
      patch: "@@ -0,0 +1 @@\n+partial",
      additions: 500,
      deletions: 0,
    },
    { filename: "screen.png", status: "added", additions: 0, deletions: 0 },
  ],
});

function provider(comparison = data()) {
  const refs = { base, head };
  const fetch = vi.fn(async (url: URL, init: RequestInit) => {
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer private-fixture-token",
    );
    if (url.href === root)
      return Response.json({
        full_name: "acme/private",
        default_branch: "trunk",
      });
    if (url.href === `${root}/branches?per_page=100&page=2`)
      return Response.json(
        [{ name: "trunk" }, { name: branch }, { name: "release]candidate" }],
        {
          headers: { link: '<https://elsewhere.invalid/>; rel="next"' },
        },
      );
    for (const [name, sha] of [
      ["trunk", refs.base],
      [branch, refs.head],
    ]) {
      if (
        url.href ===
        `${root}/git/ref/heads/${name.split("/").map(encodeURIComponent).join("/")}`
      )
        return Response.json({
          ref: `refs/heads/${name}`,
          object: { type: "commit", sha },
        });
    }
    if (url.href === `${root}/compare/${base}...${head}?per_page=100&page=1`)
      return Response.json(comparison);
    throw new Error("Unexpected provider destination.");
  });
  vi.stubGlobal("fetch", fetch);
  return { refs, fetch };
}

function engine() {
  const report = {
    summary: "The editor keeps drafts when a save fails.",
    level: "ok",
    scores: fixtureScores(0),
  } as const;
  return {
    summariseFile: vi
      .fn<PullAssessments["summariseFile"]>()
      .mockResolvedValue({ ...report, findings: [] }),
    summarisePull: vi
      .fn<PullAssessments["summarisePull"]>()
      .mockResolvedValue(report),
    checkDescription: vi.fn<NonNullable<PullAssessments["checkDescription"]>>(),
  };
}
const compare = () => getBranchComparison(grant, credentials, branch, signal);
const request = (revision: string) => ({
  grant,
  credentials,
  branch,
  signal,
  revision,
  slots: new SessionReviewSlots(),
});
afterEach(() => vi.unstubAllGlobals());

it("lists only source candidates on the requested page without following provider URLs", async () => {
  provider();
  await expect(listBranches(grant, credentials, 2, signal)).resolves.toEqual({
    defaultBranch: "trunk",
    branches: [branch, "release]candidate"],
    more: true,
  });
});

it("compares the two pinned GitHub refs via their common ancestor and labels incomplete patches", async () => {
  provider();
  const comparison = await compare();
  expect(comparison).toMatchObject({
    branch,
    defaultBranch: "trunk",
    head,
    base,
    mergeBase: ancestor,
    commits: {
      items: [{ id: head, message: "Add draft recovery" }],
      truncated: false,
    },
    files: {
      items: [
        { path: "draft.ts", partial: false },
        { path: "huge.ts", partial: true },
        { path: "screen.png", partial: true },
      ],
      truncated: false,
    },
  });
  expect(comparison.revision).toMatch(/^[a-f0-9]{64}$/u);
});

it("does not compare the default branch, a revision expression or an unsupported provider", async () => {
  const { fetch } = provider();
  await expect(
    getBranchComparison(grant, credentials, "../other", signal),
  ).rejects.toThrow("Invalid branch");
  await expect(
    getBranchComparison(
      { ...grant, url: "https://gitlab.com/acme/private" },
      credentials,
      branch,
      signal,
    ),
  ).rejects.toThrow("GitHub");
  expect(fetch).not.toHaveBeenCalled();
  await expect(
    getBranchComparison(grant, credentials, "trunk", signal),
  ).rejects.toThrow("default branch");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("rejects a mismatched pinned base instead of interpreting it as an empty result", async () => {
  const response = data();
  response.base_commit.sha = ancestor;
  provider(response);
  await expect(compare()).rejects.toThrow("unexpected branch comparison");
});

it("reviews only complete eligible diffs and synthesises their evidence without PR metadata", async () => {
  provider();
  const { revision } = await compare();
  const model = engine();
  const result = await reviewBranch(model, request(revision));
  expect(result).toMatchObject({
    revision,
    files: [{ path: "draft.ts", report: { reviewedHead: head } }],
    overview: { coverage: { reviewed: 1, listed: 2, excludedFiles: 1 } },
  });
  expect(model.checkDescription).not.toHaveBeenCalled();
  expect(model.summariseFile).toHaveBeenCalledTimes(1);
  expect(model.summarisePull.mock.calls[0][1]).toMatchObject({
    branchComparison: true,
    partial: true,
  });
  expect(model.summarisePull.mock.calls[0][1]).not.toHaveProperty(
    "description",
  );
});

it("rejects an old comparison before inference, and discards results if the default tip moved during inference", async () => {
  const { refs } = provider();
  const { revision } = await compare();
  const model = engine();
  await expect(
    reviewBranch(model, request("0".repeat(64))),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(model.summariseFile).not.toHaveBeenCalled();
  model.summarisePull.mockImplementationOnce(async () => {
    refs.base = ancestor;
    return {
      level: "ok",
      scores: fixtureScores(0),
      summary: "The draft survives.",
    };
  });
  await expect(reviewBranch(model, request(revision))).rejects.toBeInstanceOf(
    StaleFileDiffError,
  );
});

it("does not run a model on a branch already contained in the default branch", async () => {
  const response = data();
  Object.assign(response, {
    merge_base_commit: { sha: head },
    total_commits: 0,
    commits: [],
    files: [],
  });
  provider(response);
  const { revision } = await compare();
  const model = engine();
  await expect(reviewBranch(model, request(revision))).rejects.toThrow(
    "no file changes",
  );
  expect(model.summariseFile).not.toHaveBeenCalled();
  expect(model.summarisePull).not.toHaveBeenCalled();
});
