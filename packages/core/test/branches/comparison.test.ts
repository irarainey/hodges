import { afterEach, expect, it, vi } from "vitest";
import { getBranchComparison, listBranches } from "../../src/branches/review";
import {
  ancestor,
  base,
  branch,
  compare,
  credentials,
  data,
  grant,
  head,
  provider,
  signal,
} from "./fixture";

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
        {
          path: "draft.ts",
          partial: false,
          fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
        {
          path: "huge.ts",
          partial: true,
          fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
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
