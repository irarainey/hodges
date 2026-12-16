import type { FileFinding } from "@workspace/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../src/api/http";

describe("review stream payloads", () => {
  const finding: FileFinding = {
    area: "correctness",
    kind: "failure",
    side: "after",
    startLine: 7,
    endLine: 8,
    comment:
      "Interrupted jobs remain stuck because this path never resets the flag.",
  };
  const scores = {
    ...fixtureScores(1),
    correctness: { score: 3, reason: "Interrupted jobs can remain stuck." },
  };
  const pull = {
    summary: "Changes job dispatch.\n\nInterrupted jobs can remain stuck.",
    scores,
    level: "risky",
  };
  const file = { ...pull, findings: [finding] };
  const selection = { path: "jobs.ts", fingerprint: "f".repeat(64) };
  const details = {
    title: "PR title",
    description: "",
    files: { items: [], truncated: false },
    commits: { items: [], truncated: false },
  };
  const fileDone = (report: unknown) => ({
    kind: "file-done",
    file: { ...selection, report },
  });
  const event = (kind: string, payload: unknown) =>
    `event: ${kind}\ndata: ${JSON.stringify(payload)}\n\n`;
  it("preserves structured overview sources through the review stream", async () => {
    const sources = {
      revision: "private-comparison",
      sections: [
        {
          paths: ["private\tworker\njob.ts", "private-test.ts"],
          steps: [
            {
              path: "private-test.ts",
              label: "Check the failure case",
              hunk: "@@ -3 +3,2 @@",
              line: "+4",
            },
          ],
        },
      ],
    };
    await expect(
      read(event("done", { ...pull, sources }), false),
    ).resolves.toMatchObject({ sources });
  });
  it.each([
    { revision: "", sections: [{ paths: ["private.ts"] }] },
    { revision: "private-comparison", sections: [] },
    { revision: "private-comparison", sections: [{ paths: [] }] },
    {
      revision: "private-comparison",
      sections: [
        {
          paths: ["private.ts"],
          steps: [{ path: "other.ts", label: "Unrelated" }],
        },
      ],
    },
    {
      revision: "private-comparison",
      sections: [{ paths: ["private.ts", "private.ts"] }],
    },
    {
      revision: "private-comparison",
      sections: [{ paths: ["private\0path.ts"] }],
    },
  ])(
    "rejects malformed source metadata before displaying a review",
    async (sources) => {
      await expect(
        read(event("done", { ...pull, sources }), false),
      ).rejects.toThrow("Invalid review event");
    },
  );
  it("reads file commit IDs from the details response and rejects non-commit link targets", async () => {
    const file = {
      path: "jobs.ts",
      status: "added",
      lastCommit: "a".repeat(40),
    };
    const transport = vi.fn(async () =>
      Response.json({
        ...details,
        files: { truncated: false, items: [file] },
      }),
    );
    const client = new HttpApiClient(transport);
    expect((await client.getPullDetails("repo", 7)).files.items).toEqual([
      file,
    ]);
    expect(transport).toHaveBeenCalledTimes(1);
    file.lastCommit = "https://example.invalid/";
    await expect(client.getPullDetails("repo", 7)).rejects.toThrow(
      "Invalid PR file list.",
    );
  });
  it.each([
    ["", /ended before completion/],
    [event("done", { ...details, files: undefined }), /Invalid PR file list/],
  ] as const)(
    "never accepts preview wording alone as a complete display read",
    async (end, error) => {
      const preview = { title: "Live title", description: "Live body" };
      const client = new HttpApiClient(
        async () =>
          new Response(event("preview", preview) + end, {
            headers: { "Content-Type": "text/event-stream" },
          }),
      );
      const shown = vi.fn();
      await expect(
        client.getPullDetails(
          "repo",
          7,
          undefined,
          undefined,
          undefined,
          shown,
        ),
      ).rejects.toThrow(error);
      expect(shown).toHaveBeenCalledExactlyOnceWith(preview);
    },
  );
  it("delivers validated overview group counts but never accepts progress as a final review", async () => {
    const progress = vi.fn();
    const batch = { kind: "synthesis", groups: { completed: 2, total: 3 } };
    await expect(
      read(event("progress", batch), false, progress),
    ).rejects.toThrow(/before completion/);
    expect(progress).toHaveBeenCalledWith(batch);
    progress.mockClear();
    await expect(
      read(
        event("progress", { ...batch, groups: { completed: 4, total: 3 } }) +
          event("done", pull),
        false,
        progress,
      ),
    ).rejects.toThrow();
    expect(progress).not.toHaveBeenCalled();
    const writing = { kind: "synthesis", writing: true };
    await expect(
      read(event("progress", writing) + event("done", pull), false, progress),
    ).resolves.toEqual(pull);
    expect(progress).toHaveBeenCalledWith(writing);
    for (const invalid of [
      { ...batch, writing: true },
      { ...writing, writing: "yes" },
    ])
      await expect(
        read(event("progress", invalid) + event("done", pull), false, progress),
      ).rejects.toThrow();
  });
  it("rejects a saved overview whose rating contradicts its scores before showing it", async () => {
    const preview = {
      title: "PR",
      description: "",
      savedOverview: { ...pull, level: "ok" },
    };
    const client = new HttpApiClient(
      async () =>
        new Response(event("preview", preview) + event("done", details), {
          headers: { "Content-Type": "text/event-stream" },
        }),
    );
    const show = vi.fn();
    await expect(
      client.getPullDetails("repo", 7, undefined, undefined, undefined, show),
    ).rejects.toThrow("Invalid saved PR overview rating.");
    expect(show).not.toHaveBeenCalled();
  });

  it.each([
    { fileReviewLevel: "unknown" },
    { changedFiles: { count: -1, truncated: false } },
    { descriptionStatus: "ok" },
    { tabBadges: { commitReviewLevel: "unknown" } },
    { tabBadges: { reviewLevel: -1 } },
    { tabBadges: { commitCount: { count: 1 } } },
  ])(
    "rejects malformed tab badges before displaying a preview",
    async (badges) => {
      const client = new HttpApiClient(
        async () =>
          new Response(
            event("preview", { ...details, ...badges }) +
              event("done", details),
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      );
      const show = vi.fn();
      await expect(
        client.getPullDetails("repo", 7, undefined, undefined, undefined, show),
      ).rejects.toThrow(/Invalid/);
      expect(show).not.toHaveBeenCalled();
    },
  );

  it("rejects inconsistent saved rating counts instead of showing invented pills", async () => {
    const coverage = {
      listed: 2,
      reviewed: 1,
      listTruncated: false,
      partialDiffs: 0,
      breakdown: {
        risk: { dangerous: 0, risky: 2, medium: 0, low: 0, ok: 0, unrated: 0 },
        byKind: {},
      },
    };
    const client = new HttpApiClient(
      async () =>
        new Response(
          event("preview", {
            ...details,
            savedOverview: { ...pull, coverage },
          }) + event("done", details),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const shown = vi.fn();
    await expect(
      client.getPullDetails("repo", 7, undefined, undefined, undefined, shown),
    ).rejects.toThrow("Invalid saved PR overview coverage.");
    expect(shown).not.toHaveBeenCalled();
  });

  function read(body: string, standalone: boolean, progress = vi.fn()) {
    const client = new HttpApiClient(
      async () =>
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
    );
    return client.summarisePull(
      "repo",
      1,
      new AbortController().signal,
      standalone ? selection : undefined,
      undefined,
      undefined,
      {},
      progress,
    );
  }
  it("preserves skipped model IDs and rejects coverage that names more missing models than possible", async () => {
    const panelCoverage = {
      used: 1,
      selected: 2,
      reason: "unavailable",
      unavailableModels: ["retired"],
    };
    const partial = { ...file, panelCoverage };
    await expect(read(event("done", partial), true)).resolves.toEqual(partial);
    await expect(
      read(
        event("done", {
          ...file,
          panelCoverage: {
            ...panelCoverage,
            unavailableModels: ["retired", "extra"],
          },
        }),
        true,
      ),
    ).rejects.toThrow(/invalid/i);
  });
  it("preserves file findings in standalone results and in PR progress", async () => {
    await expect(read(event("done", file), true)).resolves.toEqual(file);
    const refreshed = { ...file, overviewCurrent: true };
    await expect(read(event("done", refreshed), true)).resolves.toEqual(
      refreshed,
    );
    const progress = vi.fn();
    await expect(
      read(
        event("progress", fileDone(file)) + event("done", pull),
        false,
        progress,
      ),
    ).resolves.toEqual(pull);
    expect(progress).toHaveBeenCalledExactlyOnceWith(fileDone(file));
  });
  it("preserves bullets in overview, file, commit and description reviews on the wire and on reopening", async () => {
    const overview = {
      ...pull,
      summary:
        "Jobs can now resume.\n\n- Workers pick up interrupted jobs.\n- Operators can also export the job history.\n  - Export includes older jobs.\n  - Dates use the operator's time zone.",
    };
    const checking = {
      kind: "checking-description",
      key: "a".repeat(64),
    };
    const progress = vi.fn();
    await expect(
      read(
        event("progress", checking) + event("done", overview),
        false,
        progress,
      ),
    ).resolves.toEqual(overview);
    expect(progress).toHaveBeenCalledWith(checking);
    const descriptionCheck = {
      key: checking.key,
      verdict: "Good description",
      explanation: {
        reason:
          "The wording matches the export feature.\n\n- It identifies what the export includes.\n  - Older jobs are kept.\n  - Dates use local time.",
      },
    };
    const fileReview = { ...file, summary: overview.summary };
    await expect(read(event("done", fileReview), true)).resolves.toEqual(
      fileReview,
    );
    const cached = {
      pull: { ...overview, descriptionCheck },
      files: [{ ...selection, report: fileReview }],
    };
    const client = new HttpApiClient(async () =>
      Response.json({ ...details, cached }),
    );
    expect((await client.getPullDetails("repo", 1)).cached).toEqual(cached);
    const commit = new HttpApiClient(async () => Response.json(overview));
    await expect(
      commit.summarisePull("repo", 1, new AbortController().signal, {
        commit: "a".repeat(40),
      }),
    ).resolves.toEqual(overview);
  });
  it("accepts four line notes when each supports a different serious area", async () => {
    const scores = fixtureScores(3);
    const four = {
      ...file,
      scores,
      findings: Object.keys(scores).map((area, i) => ({
        ...finding,
        area,
        startLine: i + 1,
        endLine: i + 1,
      })),
    };
    await expect(read(event("done", four), true)).resolves.toEqual(four);
  });
  it("keeps older PR overviews readable without interpreting their retired walkthrough field", async () => {
    const head = "b".repeat(40);
    const revision = JSON.stringify([head, "a".repeat(40)]);
    const step = {
      title: "Keep the draft",
      explanation: "The draft survives a failed save.",
      side: "after",
      path: "save.ts",
      line: 12,
    };
    const walkthrough = {
      head,
      revision,
      steps: [
        { ...step, summaryLine: 2 },
        { ...step, path: "form.ts", side: "context" },
      ],
    };
    const overview = {
      ...pull,
      walkthrough,
      summary:
        "Failed saves no longer lose work.\n\n### Drafts survive a failed save\nThe editor clears the draft only after saving.\n- Closing an unsaved draft still discards it.\n\n### Older drafts can be exported\nThe exporter now includes archived items.",
    };
    await expect(
      read(event("done", { ...overview, headCommit: head, revision }), false),
    ).resolves.toMatchObject(overview);
    const cached = { pull: overview, files: [] };
    const client = new HttpApiClient(async () =>
      Response.json({ ...details, cached }),
    );
    expect((await client.getPullDetails("repo", 1)).cached).toEqual(cached);
    await expect(
      read(event("done", { ...file, walkthrough }), true),
    ).rejects.toThrow();
    const commit = new HttpApiClient(async () => Response.json(overview));
    await expect(
      commit.summarisePull("repo", 1, new AbortController().signal, {
        commit: head,
      }),
    ).rejects.toThrow("Invalid review result");
  });
  it.each([
    {
      verdict: null,
      explanation: { reason: "No check succeeded.", paths: [] },
    },
    {
      verdict: "Clear",
      explanation: { reason: "Matches the new timeout.", paths: "job.ts" },
    },
    { verdict: "Incorrect", explanation: { paths: ["job.ts"] } },
  ])(
    "rejects malformed verdict explanations in progress and saved reviews",
    async (fields) => {
      const descriptionCheck = { key: "a".repeat(64), ...fields };
      const progress = vi.fn();
      await expect(
        read(
          event("progress", { kind: "synthesis", descriptionCheck }) +
            event("done", pull),
          false,
          progress,
        ),
      ).rejects.toThrow();
      expect(progress).not.toHaveBeenCalled();
      const client = new HttpApiClient(async () =>
        Response.json({
          ...details,
          cached: { files: [], pull: { ...pull, descriptionCheck } },
        }),
      );
      await expect(client.getPullDetails("repo", 1)).rejects.toThrow();
    },
  );
  it("reports all completed file reviews in groups without counting unavailable files", async () => {
    const coverage = {
      listed: 501,
      reviewed: 500,
      groupedFiles: 500,
      partialDiffs: 0,
      listTruncated: false,
      digest: {
        omittedFileDetails: 400,
        bySeverity: { ok: 500, unavailable: 1 },
      },
    };
    await expect(
      read(event("done", { ...pull, coverage }), false),
    ).resolves.toMatchObject({ coverage });
    await expect(
      read(
        event("done", {
          ...pull,
          coverage: { ...coverage, groupedFiles: 501 },
        }),
        false,
      ),
    ).rejects.toThrow("Invalid review event");
  });
  it("accepts a settings review inside a mixed PR but not a mixed scorecard as a file review", async () => {
    const ok = { score: 0, reason: "No change to this behaviour." };
    const config = {
      ...file,
      scores: {
        validity: ok,
        compatibility: ok,
        exposure: {
          score: 3,
          reason: "The service now accepts anonymous requests.",
        },
        operations: ok,
      },
      findings: [
        {
          ...finding,
          area: "exposure",
          kind: "access",
          comment: "The service now accepts anonymous requests.",
        },
      ],
    };
    const mixed = {
      ...pull,
      scores: {
        outcome: ok,
        alignment: ok,
        protection: config.scores.exposure,
        recovery: ok,
      },
    };
    const progress = vi.fn();
    const fileEvent = {
      kind: "file-done",
      file: { ...selection, path: "service.yaml", report: config },
    };
    await expect(
      read(
        event("progress", fileEvent) + event("done", mixed),
        false,
        progress,
      ),
    ).resolves.toEqual(mixed);
    expect(progress).toHaveBeenCalledWith(fileEvent);
    await expect(
      read(event("done", { ...mixed, findings: [] }), true),
    ).rejects.toThrow("Invalid review event");
  });
  it("rejects a cached PR substituted for a file when reopening details", async () => {
    const client = new HttpApiClient(async () =>
      Response.json({
        ...details,
        cached: { pull, files: [{ ...selection, report: pull }] },
      }),
    );
    await expect(client.getPullDetails("repo", 1)).rejects.toThrow(
      "Invalid cached review",
    );
  });
  it("rejects a commit timestamp outside the displayable date range", async () => {
    const client = new HttpApiClient(async () =>
      Response.json({
        ...details,
        commits: {
          items: [
            {
              id: "a".repeat(40),
              message: "Change",
              committedAt: Number.MAX_SAFE_INTEGER,
            },
          ],
          truncated: false,
        },
      }),
    );
    await expect(client.getPullDetails("repo", 1)).rejects.toThrow(
      "commit time",
    );
  });
  it.each([
    ["file instead of a PR", "done", file, false],
    ["PR instead of a file", "done", pull, true],
    [
      "invalid overview status",
      "done",
      { ...file, overviewCurrent: "true" },
      true,
    ],
    [
      "legacy rating section",
      "done",
      { ...file, rationale: "Extra section." },
      true,
    ],
    [
      "over-nested bullet in a file review",
      "done",
      {
        ...file,
        summary:
          "Changes dispatch.\n\n- Routes jobs by type.\n  - Retries delayed jobs.\n    - Other changes.",
      },
      true,
    ],
    ["incorrect PR label", "done", { ...pull, level: "dangerous" }, false],
    ["malformed PR coverage", "done", { ...pull, coverage: {} }, false],
    [
      "note on an unavailable check",
      "progress",
      {
        kind: "synthesis",
        descriptionCheck: {
          key: "a".repeat(64),
          verdict: null,
          note: "Unchecked text.",
        },
      },
      false,
    ],
    [
      "oversized description note",
      "done",
      {
        ...pull,
        descriptionCheck: {
          key: "a".repeat(64),
          verdict: "Clear",
          note: "x".repeat(241),
        },
      },
      false,
    ],
    [
      "incorrect file label",
      "progress",
      fileDone({ ...file, level: "dangerous" }),
      false,
    ],
    ["PR in file progress", "progress", fileDone(pull), false],
    [
      "invalid navigation range",
      "progress",
      fileDone({ ...file, sourceLine: "+7:1" }),
      false,
    ],
    [
      "PR in completed file list",
      "done",
      { ...pull, fileReviews: [{ ...selection, report: pull }] },
      false,
    ],
    [
      "finding on a low-scoring area",
      "done",
      { ...file, findings: [{ ...finding, area: "maintainability" }] },
      true,
    ],
    [
      "awareness as a finding",
      "done",
      { ...file, findings: [{ ...finding, kind: "awareness" }] },
      true,
    ],
    [
      "finding outside the scorecard",
      "done",
      { ...file, findings: [{ ...finding, area: "clarity" }] },
      true,
    ],
    [
      "too many findings",
      "done",
      { ...file, findings: Array(4).fill(finding) },
      true,
    ],
  ] as const)("rejects %s", async (_, kind, payload, standalone) => {
    const progress = vi.fn();
    await expect(
      read(event(kind, payload), standalone, progress),
    ).rejects.toThrow("Invalid review event");
    expect(progress).not.toHaveBeenCalled();
  });
});
