import { expect, vi } from "vitest";
import { getBranchComparison } from "../../src/branches/review";
import type { PullAssessments } from "../../src/contracts/analysis-engine";
import { SessionReviewSlots } from "../../src/review/scheduler";
import { fixtureScores } from "../fixtures/risk-scores";

const root = "https://api.github.com/repos/acme/private";
export const grant = {
  url: "https://github.com/acme/private",
  auth: "token",
  token: "private-fixture-token",
} as const;
export const credentials = {
  mode: "github",
  token: "unused-model-token",
} as const;
export const branch = "feature/docs#1";
export const head = "a".repeat(40);
export const base = "b".repeat(40);
export const ancestor = "c".repeat(40);
export const signal = new AbortController().signal;
export const data = () => ({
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

export function provider(comparison = data()) {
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
      ["release", refs.base],
      [branch, refs.head],
      ["same-head", refs.head],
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
    if (
      url.href ===
      `${root}/compare/${refs.base}...${refs.head}?per_page=100&page=1`
    )
      return Response.json(comparison);
    throw new Error("Unexpected provider destination.");
  });
  vi.stubGlobal("fetch", fetch);
  return { refs, fetch };
}

export function engine() {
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
export const compare = () =>
  getBranchComparison(grant, credentials, branch, signal);
export const request = (revision: string) => ({
  grant,
  credentials,
  branch,
  signal,
  revision,
  slots: new SessionReviewSlots(),
});

export function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
