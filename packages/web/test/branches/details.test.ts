import type { BranchComparison } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import BranchDetails from "../../src/branches/BranchDetails.vue";
import BranchFiles from "../../src/branches/BranchFiles.vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { launch, repo, report } from "../workspace/fixture";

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
      render: () => h(BranchDetails, { controller: branches, narrow: false }),
    }).use(pinia),
  );
  for (const section of [
    "Overview",
    "Files",
    "Commits",
    "No file changes",
    "trunk",
  ])
    expect(html).toContain(section);
  expect(html).not.toMatch(
    /Review branch|Review again|Description|Conversations|Ask Hodges|Open PR|approval/i,
  );
});

it("renders a renamed file, partial patch and file assessment as text without PR actions", async () => {
  const files: BranchComparison["files"] = {
    truncated: true,
    items: [
      {
        path: "new.ts",
        previousPath: "old.ts",
        status: "renamed",
        patch: "+<script>alert(1)</script>",
        partial: true,
      },
    ],
  };
  const html = await renderToString(
    h(BranchFiles, {
      files,
      review: {
        revision: "r",
        overview: report,
        files: [{ path: "new.ts", report: { ...report, findings: [] } }],
      },
    }),
  );
  for (const text of [
    "old.ts",
    "new.ts",
    "renamed",
    "Only part",
    "incomplete file list",
    "&lt;script&gt;",
    "Updated text.",
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/<script>|Ask Hodges|Comment on PR/);
});
