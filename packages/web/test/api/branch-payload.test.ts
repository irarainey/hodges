import { expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../src/api/http";

it("accepts SHA-256 branch evidence and reviewed heads only for GitLab", async () => {
  const url = "https://gitlab.com/group/project";
  const sha1Repo = "https://github.com/group/project";
  const signal = new AbortController().signal;
  const head = "e".repeat(64),
    revision = "f".repeat(64);
  const path = "run.sh",
    fingerprint = "1".repeat(64);
  const file = {
    path,
    fingerprint,
    report: {
      level: "ok",
      scores: fixtureScores(0),
      reviewedHead: head,
      findings: [],
      summary: "The script now runs directly.",
    },
  };
  const overview = {
    level: "ok",
    scores: fixtureScores(0),
    summary: "The script now runs directly.",
  };
  const mixed = {
    revision,
    files: [{ path, report: file.report }],
    overview: {
      ...overview,
      failedFilePaths: ["retry.sh"],
      coverage: {
        listed: 2,
        reviewed: 1,
        partialDiffs: 0,
        listTruncated: false,
        failedReviews: 1,
      },
    },
    retainedFiles: [{ ...file, path: "retry.sh" }],
  };
  const comparison = {
    branch: "work",
    defaultBranch: "main",
    head,
    base: "b".repeat(64),
    mergeBase: "c".repeat(64),
    revision,
    files: {
      items: [path, "retry.sh"].map((path) => ({
        path,
        fingerprint,
        status: "modified",
        patch: "+new",
        partial: false,
      })),
      truncated: false,
    },
    commits: {
      items: [{ id: head, message: "Change the script" }],
      truncated: false,
    },
    cached: {
      files: [file],
      overview: mixed.overview,
      retainedFiles: mixed.retainedFiles,
    },
  };
  const progress = { kind: "file-done", revision, file };
  const transport = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ head, mayRestore: true }))
    .mockResolvedValueOnce(Response.json(comparison))
    .mockResolvedValueOnce(
      new Response(
        `event: progress\ndata: ${JSON.stringify(progress)}\n\nevent: done\ndata: ${JSON.stringify(mixed)}\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      ),
    )
    .mockResolvedValueOnce(Response.json(file))
    .mockResolvedValueOnce(Response.json({ head, mayRestore: true }))
    .mockResolvedValueOnce(Response.json(comparison))
    .mockResolvedValueOnce(Response.json(file));
  const client = new HttpApiClient(transport);
  await expect(client.getBranchHead(url, "work", signal)).resolves.toEqual({
    head,
    mayRestore: true,
  });
  await expect(
    client.getBranchComparison(url, "work", signal),
  ).resolves.toEqual(comparison);
  const seen = vi.fn();
  await expect(
    client.reviewBranch(
      url,
      "work",
      revision,
      signal,
      undefined,
      undefined,
      {},
      seen,
    ),
  ).resolves.toEqual(mixed);
  expect(seen).toHaveBeenCalledWith(progress);
  await expect(
    client.reviewBranchFile(url, "work", revision, path, signal),
  ).resolves.toEqual(file);
  await expect(client.getBranchHead(sha1Repo, "work", signal)).rejects.toThrow(
    "Invalid branch tip",
  );
  await expect(
    client.getBranchComparison(sha1Repo, "work", signal),
  ).rejects.toThrow("Invalid branch comparison");
  await expect(
    client.reviewBranchFile(sha1Repo, "work", revision, path, signal),
  ).rejects.toThrow("Invalid branch file review");
  transport.mockResolvedValueOnce(
    Response.json({ ...mixed, retainedFiles: [file] }),
  );
  await expect(
    client.reviewBranch(url, "work", revision, signal),
  ).rejects.toThrow("Invalid retained branch file reviews.");
  transport.mockResolvedValueOnce(
    Response.json({
      ...comparison,
      cached: {
        ...comparison.cached,
        retainedFiles: [
          { ...mixed.retainedFiles[0], fingerprint: "no longer current" },
        ],
      },
    }),
  );
  await expect(client.getBranchComparison(url, "work", signal)).rejects.toThrow(
    "Invalid cached branch review.",
  );
});
