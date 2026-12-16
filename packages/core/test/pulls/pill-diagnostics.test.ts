import { expect, it, onTestFinished, vi } from "vitest";
import {
  type Activity,
  activityLog,
  diagnosticLine,
} from "../../src/observability/activity-log";
import {
  hostFinish,
  withHostDiagnostics,
} from "../../src/observability/host-diagnostics";
import { PreparedPulls, readOpenPull } from "../../src/pulls/details";
import { readPullPage } from "../../src/pulls/list/read-page";

it("reports Azure pill counts for a page and the evidence for one PR without identifying it or its voters", async () => {
  const viewer = "12345678-1000-4000-8000-0123456789ab";
  const repo = "00000000-0000-0000-0000-000000000075";
  const grant = {
    url: "https://dev.azure.com/private-org/private-project/_git/private-repo",
    auth: "token",
    token: "private-pat",
  } as const;
  const credentials = { mode: "github", token: "private-model-token" } as const;
  const row = {
    pullRequestId: 7,
    status: "active",
    title: "private-title",
    createdBy: { id: viewer.toUpperCase(), displayName: "private-name" },
    repository: { id: repo },
    isDraft: true,
    mergeStatus: "conflicts",
    supportsIterations: false,
    sourceRefName: "private-source",
    targetRefName: "private-target",
    lastMergeSourceCommit: { commitId: "a".repeat(40) },
    lastMergeTargetCommit: { commitId: "b".repeat(40) },
  };
  const headers = { "x-vss-userdata": `${viewer}:private-email` };
  let reviewerList: "partial" | "team-only" | "complete" = "partial";
  let individual = { id: viewer, vote: 5 };
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const url = new URL(String(address));
      const path = url.pathname;
      if (path.endsWith("/private-repo")) return Response.json({ id: repo });
      if (path.endsWith("/pullrequests"))
        return Response.json({ value: [row] });
      if (path.endsWith("/7")) return Response.json(row);
      if (path.endsWith("/reviewers")) {
        const peer = {
          id: "private-peer",
          displayName: "private-name",
          vote: 10,
        };
        if (reviewerList === "team-only")
          return Response.json(
            { value: [{ id: "private-team", isContainer: true, vote: 10 }] },
            { headers },
          );
        return reviewerList === "partial"
          ? Response.json(
              { value: [peer] },
              {
                headers: {
                  ...headers,
                  "x-ms-continuationtoken": "private-cursor",
                },
              },
            )
          : Response.json(
              [peer, { id: "private-team", isContainer: true, vote: 10 }],
              { headers },
            );
      }
      if (path.endsWith(`/reviewers/${viewer}`))
        return Response.json(individual);
      if (path.endsWith("/diffs/commits"))
        return Response.json({
          aheadCount: 1,
          behindCount: 0,
          allChangesIncluded: true,
          changes: [{ changeType: "edit", item: { path: "/private-file" } }],
        });
      if (path.endsWith("/commits"))
        return Response.json({
          value: [
            {
              commitId: row.lastMergeSourceCommit.commitId,
              comment: "private-message",
            },
          ],
        });
      if (path.endsWith("/threads")) return Response.json({ value: [] });
      throw new Error("Unexpected provider read");
    });
  onTestFinished(() => fetch.mockRestore());
  const lines: string[] = [];
  const log = activityLog("desktop", (record) =>
    lines.push(diagnosticLine(record)),
  );
  function logged<T>(action: Activity, run: () => Promise<T>) {
    return withHostDiagnostics(
      async () => {
        const finish = hostFinish(log(action));
        const result = await run();
        finish("completed");
        return result;
      },
      action === "listPullRequests" ? undefined : "a".repeat(64),
    );
  }
  const signal = new AbortController().signal;
  const page = await logged("listPullRequests", () =>
    readPullPage(grant, credentials, 1, { signal }),
  );
  expect(page.items[0].approvedByMe).toBe(true);
  expect(page.items[0].authoredByMe).toBe(true);
  expect(JSON.stringify(page)).not.toContain(viewer.toUpperCase());
  expect(page.items[0].approvalCount).toBeUndefined();
  expect(lines.at(-1)).toMatch(
    /listedPRs=1 knownFileCounts=1 truncatedFileCounts=0 draftPills=1 knownApprovalCounts=0 prsWithApprovals=1.*conflictPills=1/,
  );
  expect(lines.at(-1)).not.toContain("azureViewerVote");

  const prepared = new PreparedPulls();
  onTestFinished(() => prepared.clear());
  const open = await logged("getPullDetails", () =>
    prepared.open(grant, credentials, 7, signal),
  );
  expect(open.feedback.approvedByMe).toBe(true);
  expect(open.feedback.authoredByMe).toBe(true);
  expect(lines.at(-1)).toContain("filesWithCommit=1");
  expect(lines.at(-1)).toContain(
    "azureReviewerList=partial azureViewerVote=approved",
  );
  expect(lines.at(-1)).toContain(
    "changedFiles=1 draft=yes approvals=2+ comments=0 approvedByMe=yes conflict=yes",
  );

  const refresh = () =>
    logged("getOpenPull", () =>
      readOpenPull(grant, credentials, 7, signal, () => undefined),
    );
  reviewerList = "team-only";
  expect(await refresh()).toMatchObject({
    approvedByMe: true,
    approvalCount: undefined,
    minimumApprovals: 1,
  });
  individual = { id: "private-other-voter", vote: 10 };
  expect(await refresh()).toMatchObject({
    approvedByMe: undefined,
    minimumApprovals: 1,
  });
  expect(lines.at(-1)).toContain("approvedByMe=unknown");
  reviewerList = "complete";
  expect(await refresh()).toMatchObject({
    approvedByMe: false,
    approvalCount: 1,
  });
  expect(lines.at(-1)).toContain(
    "azureReviewerList=complete azureViewerVote=not-listed",
  );
  expect(lines.at(-1)).toContain(
    "changedFiles=1 draft=yes approvals=1 comments=0 approvedByMe=no conflict=yes",
  );
  expect(lines.join("")).not.toMatch(
    /private-|12345678|00000000-0000|dev\.azure\.com/,
  );
});
