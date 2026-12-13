import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import BranchDetails from "../../src/branches/BranchDetails.vue";
import { branchFileReviews } from "../../src/branches/branch-file-list";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { launch, repo } from "../workspace/fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it("shows only branch sections and does not offer a review when the branch has no changed files", async () => {
  const {
    api,
    controller: { branches },
    pinia,
  } = launch();
  useWorkspaceProfile().settings.selectedBranches = { [repo]: ["topic"] };
  vi.spyOn(api, "getBranchComparison").mockResolvedValue({
    branch: "topic",
    defaultBranch: "trunk",
    head: "a".repeat(40),
    base: "b".repeat(40),
    mergeBase: "c".repeat(40),
    revision: "a".repeat(64),
    files: { items: [], truncated: false },
    commits: { items: [], truncated: false },
  });
  const run = vi.spyOn(api, "reviewBranch");
  await branches.open("topic");
  await branches.runReview();
  expect(run).not.toHaveBeenCalled();
  const html = await renderToString(
    createSSRApp({
      render: () =>
        h(BranchDetails, {
          controller: branches,
          fileReviews: branchFileReviews(branches),
          narrow: false,
          chatOpen: false,
        }),
    }).use(pinia),
  );
  for (const section of [
    "Overview",
    "Files",
    "Commits",
    "No file changes",
    'aria-label="Conversations"',
    "trunk",
  ])
    expect(html).toContain(section);
  expect(html).not.toMatch(/Review all files|Review again|Open PR|approval/i);
});
