import { expect, it, vi } from "vitest";
import {
  isReviewNarrative,
  type PullReport,
  reviewBudget,
} from "../../../src/contracts/api";
import type { PullDetails } from "../../../src/pulls/details";
import { overviewContext } from "../../../src/review/overview/source-context";
import {
  type ChangeEvidence,
  maxPullEvidenceBytes,
  type PullEvidence,
  synthesisePull,
} from "../../../src/review/overview/synthesis";
import {
  parsePullReport,
  ReviewFormatError,
  UnsupportedAggregateRating,
} from "../../../src/review/reports/parse";
import { isRiskScores, overallRisk } from "../../../src/review/reports/risk";
import { SessionReviewSlots } from "../../../src/review/scheduler";
import { fixtureScores } from "../../fixtures/risk-scores";

const review = {
  summary:
    "The writer now returns an ID.\n\nReaders receive the identifier instead of the object.",
  level: "risky",
  scores: {
    ...fixtureScores(null),
    correctness: { score: 3, reason: "The return type changed." },
  },
} as const;
const details: PullDetails = {
  title: "Update record format",
  description: "No behaviour change intended.",
  commits: {
    items: [{ id: "1", message: "Use record IDs" }],
    truncated: false,
  },
  files: { items: [], truncated: false },
};
const writer = {
  path: "writer.ts",
  status: "modified",
  patch: "+id",
  partial: false,
  review: { summary: review.summary, scores: review.scores, findings: [] },
};
const missing = {
  path: "asset.bin",
  status: "added",
  unavailable: "No text diff.",
};

async function synthesise(
  changes: ChangeEvidence[],
  pr = details,
  sources?: ReadonlyMap<string, string>,
  scope: PullEvidence["scope"] = "whole PR",
  expectedChangeCount?: number,
) {
  const assess = vi.fn(async (e: PullEvidence) => ({
    ...review,
    scores: fixtureScores(e.highestFileScore),
  }));
  const report = await synthesisePull(
    pr,
    changes,
    assess,
    new AbortController().signal,
    scope,
    0,
    undefined,
    sources,
    undefined,
    undefined,
    {
      slots: new SessionReviewSlots(),
      combine: async ([first]) => [
        { path: first.path, summary: "Combined fixture." },
      ],
    },
    expectedChangeCount,
  );
  expect(assess).toHaveBeenCalledOnce();
  const evidence = assess.mock.calls[0][0];
  expect(Buffer.byteLength(JSON.stringify(evidence))).toBeLessThanOrEqual(
    maxPullEvidenceBytes,
  );
  expect(report.coverage).toEqual(evidence.coverage);
  return evidence;
}

it("keeps the count with a reviewed patch excerpt but not with a missing file review", async () => {
  const head = "a".repeat(40);
  const pr = {
    ...details,
    headCommit: head,
    revision: JSON.stringify([head, "b".repeat(40)]),
  };
  const excerpt = { ...writer, partial: true };
  const evidence = (changes: ChangeEvidence[]) =>
    synthesise(changes, pr, undefined, "whole PR", 2);
  expect((await evidence([excerpt])).expectedChangeCount).toBe(2);
  expect(
    (await evidence([excerpt, missing])).expectedChangeCount,
  ).toBeUndefined();
});

it("provides available raw patches and original assessments when the entire payload fits", async () => {
  const failed = {
    path: "reader.ts",
    status: "modified",
    reviewFailed: true,
    partial: false,
  } as const;
  const evidence = await synthesise(
    [{ ...writer, partial: true }, missing, failed],
    {
      ...details,
      files: { items: [], truncated: true },
    },
  );
  expect(evidence).toMatchObject({
    scope: "whole PR",
    profile: "mixed",
    partial: true,
    changes: [
      {
        path: "writer.ts",
        partial: true,
        patch: "+id",
        review: {
          summary: review.summary,
          scores: review.scores,
          findings: [],
        },
      },
      missing,
      failed,
    ],
    coverage: {
      listed: 3,
      reviewed: 1,
      failedReviews: 1,
      partialDiffs: 1,
      listTruncated: true,
    },
  });
  expect(evidence.changes[0]).not.toHaveProperty("review.level");
  expect(evidence).not.toHaveProperty("commits");
  expect(evidence).not.toHaveProperty("description");
  expect(evidence).not.toHaveProperty("title");
  expect(evidence.coverage).not.toHaveProperty("digest");
});

const oldFile = {
  ...writer,
  path: "legacy/save.ts",
  status: "removed",
  patch: "@@ -1,2 +0,0 @@\n-export function save() {\n-  return persist(); }",
};
const newFile = {
  ...writer,
  path: "storage/write.ts",
  status: "added",
  patch: "@@ -0,0 +1,2 @@\n+export function save() {\n+  return persist(); }\n",
};

it.each([false, true])(
  "links moved text but keeps edited and unreviewable renames distinct (digest: %s)",
  async (digest) => {
    const edited = {
      ...writer,
      path: "storage/retry.ts",
      previousPath: "legacy/retry.ts",
      status: "edit, rename",
      patch: "@@ -1 +1 @@\n-attempts = 3\n+attempts = 5",
      review: {
        ...writer.review,
        summary: "Retries now allow five attempts instead of three.",
      },
    };
    const unavailable = {
      ...missing,
      status: "renamed",
      previousPath: "old.bin",
    };
    const evidence = await synthesise([
      newFile,
      edited,
      oldFile,
      unavailable,
      ...(digest
        ? [{ ...writer, patch: "x".repeat(maxPullEvidenceBytes) }]
        : []),
    ]);
    expect(Boolean(evidence.coverage.digest)).toBe(digest);
    if (digest)
      expect(evidence.pathChanges).toEqual({
        listedRenames: 2,
        unreviewedRenames: 1,
        matchingTextPairs: 1,
      });
    expect(evidence.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: oldFile.path,
          matchingTextPath: newFile.path,
        }),
        expect.objectContaining({
          path: newFile.path,
          matchingTextPath: oldFile.path,
        }),
        expect.objectContaining(unavailable),
        expect.objectContaining({
          path: edited.path,
          previousPath: edited.previousPath,
          ...(digest
            ? { summary: edited.review.summary }
            : { patch: edited.patch }),
        }),
      ]),
    );
    expect(evidence.coverage.reviewed).toBe(evidence.changes.length - 1);
  },
);

it("doesn't pair ambiguous copies, partial files or different final newlines", async () => {
  for (const candidates of [
    [newFile, { ...newFile, path: "copy.ts" }],
    [{ ...newFile, partial: true }],
    [{ ...newFile, patch: `${newFile.patch}\\ No newline at end of file` }],
    [{ ...newFile, patch: newFile.patch.replace("persist", "discard") }],
  ]) {
    const evidence = await synthesise([oldFile, ...candidates]);
    expect(evidence.changes.some((file) => file.matchingTextPath)).toBe(false);
  }
});

it("switches from raw patches to a digest at the exact size of the serialized UTF-8 envelope", async () => {
  const row = { ...writer, patch: '+"quoted" 😀\n' };
  const extra =
    maxPullEvidenceBytes -
    Buffer.byteLength(JSON.stringify(await synthesise([row, missing])));
  row.patch += "x".repeat(extra);
  const atLimit = await synthesise([row, missing]);
  expect(Buffer.byteLength(JSON.stringify(atLimit))).toBe(maxPullEvidenceBytes);
  expect(atLimit.changes[0]).toHaveProperty("patch", row.patch);
  row.patch += "x";
  const over = await synthesise([row, missing]);
  expect(over.coverage.digest).toMatchObject({ omittedFileDetails: 0 });
  expect(over.changes[0]).not.toHaveProperty("patch");
});

it("caps supplemental source without losing full summaries or findings when only the patches need a digest", async () => {
  const changes = Array.from({ length: 12 }, (_, i) => ({
    ...writer,
    path: `writers/${i}.ts`,
    patch: "x".repeat(3000),
    review: {
      ...writer.review,
      context: "whole-file" as const,
      summary: `${"The writer stores the record ID. ".repeat(7)}\n\nReader ${i} now uses that ID.`,
    },
  }));
  const sources = new Map(
    changes.map(({ path }) => [
      path,
      `// ${path}\n${"const label = 'café';\n".repeat(80)}`,
    ]),
  );
  const evidence = await synthesise(changes, details, sources);
  expect(evidence.coverage.digest?.omittedFileDetails).toBe(0);
  expect(evidence.groupOutcomes).toBeUndefined();
  expect(evidence.changes).toHaveLength(changes.length);
  for (const change of changes)
    expect(evidence.changes).toContainEqual(
      expect.objectContaining({
        path: change.path,
        summary: change.review.summary,
        findings: expect.arrayContaining([
          expect.objectContaining({ reason: "The return type changed." }),
        ]),
      }),
    );
  expect(evidence.postChangeFiles?.length).toBeGreaterThan(0);
  expect(
    Buffer.byteLength(JSON.stringify(evidence.postChangeFiles)),
  ).toBeLessThanOrEqual(6000);
});

it("connects file findings with the resulting source, without widening the commit or diff-only scope", async () => {
  const caller = {
    ...writer,
    path: "reader.ts",
    review: { ...writer.review, context: "whole-file" as const },
  };
  const sources = new Map([
    [
      caller.path,
      "import { write } from './writer';\nexport const label = () => write().name;",
    ],
    [writer.path, "not read for this diff-only assessment"],
    ["unlisted.ts", "not in the PR"],
  ]);
  const changes = [writer, caller, missing];
  const evidence = await synthesise(changes, details, sources);
  expect(evidence).toMatchObject({
    changes: [
      { path: writer.path, patch: writer.patch, review: writer.review },
      { path: caller.path },
      missing,
    ],
    postChangeFiles: [{ path: caller.path, text: sources.get(caller.path) }],
    coverage: { overviewContextFiles: 1 },
  });
  expect(
    await synthesise(changes, details, sources, "commit"),
  ).not.toHaveProperty("postChangeFiles");
});

it("keeps representative source and serious findings together in a bounded overview digest", async () => {
  const changes = Array.from({ length: 80 }, (_, i) => ({
    ...writer,
    path: `${i === 79 ? "ui" : "service"}/${i}.ts`,
    review: {
      ...writer.review,
      context: "whole-file" as const,
      scores: i === 79 ? review.scores : fixtureScores(0),
    },
    patch: "x".repeat(900),
  }));
  const source = `import client from './client';\n${'"😀\\'.repeat(1000)}\nexport default client;`;
  const sources = new Map(changes.map(({ path }) => [path, source]));
  const evidence = await synthesise(changes, details, sources);
  expect(evidence.coverage.digest).toBeDefined();
  expect(evidence.changes).toContainEqual(
    expect.objectContaining({
      path: "ui/79.ts",
      severity: "risky",
      findings: [expect.objectContaining({ score: 3 })],
    }),
  );
  expect(evidence.postChangeFiles).toContainEqual(
    expect.objectContaining({
      path: "ui/79.ts",
      opening: expect.stringContaining("import client"),
      ending: expect.stringContaining("export default client"),
    }),
  );
  expect(
    evidence.postChangeFiles?.some(({ path }) => path.startsWith("service/")),
  ).toBe(true);
  expect(evidence.coverage.overviewContextFiles).toBe(
    evidence.postChangeFiles?.length,
  );
  expect(await synthesise(changes.reverse(), details, sources)).toEqual(
    evidence,
  );
});

it("shortens supplemental source rather than dropping complete assessments and patches that still fit", async () => {
  const change = {
    ...writer,
    review: { ...writer.review, context: "whole-file" as const },
  };
  const changes = [
    { ...change, patch: "x".repeat(14500) },
    { ...change, path: "reader.ts", patch: "y".repeat(14500) },
  ];
  const sources = new Map([
    [change.path, `header\n${"unchanged\n".repeat(1000)}footer\n`],
  ]);
  const evidence = await synthesise(changes, details, sources);
  expect(evidence.coverage.digest).toBeUndefined();
  expect(evidence.changes).toMatchObject(changes);
  expect(evidence.postChangeFiles).toEqual([
    {
      path: change.path,
      opening: expect.stringMatching(/^header\n/),
      ending: expect.stringMatching(/footer\n$/),
    },
  ]);
});

it("keeps the same direct patches, explanations and caveats with less supplemental source", async () => {
  const changes = ["reader.ts", "writer.ts"].map((path) => ({
    ...writer,
    path,
    review: { ...writer.review, context: "whole-file" as const },
  }));
  const sources = new Map(
    changes.map(({ path }) => [
      path,
      `import store from './store';\n${"// ordinary wiring\n".repeat(500)}export default store;\n`,
    ]),
  );
  const trimmed = await synthesise(changes, details, sources);
  const { postChangeFiles, ...base } = trimmed;
  const uncapped: PullEvidence = { ...base, coverage: { ...base.coverage } };
  overviewContext(changes, sources)?.attach(uncapped, maxPullEvidenceBytes);
  expect(uncapped.postChangeFiles?.map((s) => "text" in s)).toEqual([
    true,
    true,
  ]);
  expect(uncapped.changes).toEqual(changes);
  expect(
    postChangeFiles?.map(
      (s) =>
        "opening" in s &&
        s.opening.includes("import store") &&
        s.ending.includes("export default store"),
    ),
  ).toEqual([true, true]);
  expect(Buffer.byteLength(JSON.stringify(postChangeFiles))).toBeLessThan(6000);
  expect(
    Buffer.byteLength(JSON.stringify(uncapped)) -
      Buffer.byteLength(JSON.stringify(trimmed)),
  ).toBeGreaterThan(12_000);
});

it("sizes the overall narrative from reviewed changes before digest sampling, not from unavailable files", async () => {
  const unavailable = Array.from({ length: 600 }, (_, i) => ({
    ...missing,
    path: `artifact-${i}.bin`,
  }));
  const tiny = await synthesise([writer, ...unavailable]);
  const expanded = await synthesise([
    {
      ...writer,
      patch: `@@ -1,76 +1,76 @@\n context\n${"-before\n".repeat(75)}${"+after\n".repeat(75)}`,
    },
    ...unavailable,
  ]);
  expect(expanded.coverage.digest?.omittedFileDetails).toBeGreaterThan(0);
  expect(expanded.reviewedChangedLines).toBe(150);
  const baseLimit = reviewBudget("whole PR", "short").summary.max;
  const summary = `${Array(baseLimit).fill("changed").join(" ")}\n\nDetails.`;
  const response = JSON.stringify({
    changeCount: 1,
    scores: review.scores,
    summary,
  });
  const parse = (evidence: PullEvidence) =>
    parsePullReport(response, reviewBudget("whole PR", "short", evidence));
  expect(() => parse(tiny)).toThrow(ReviewFormatError);
  expect(parse(expanded).summary).toBe(summary);
});

it("ranks findings across all files, interleaves directories and areas on ties, and counts every omission", async () => {
  const changes: ChangeEvidence[] = Array.from({ length: 1500 }, (_, i) => ({
    ...writer,
    path: `src/mod${String(i).padStart(4, "0")}.ts`,
  }));
  const danger = {
    ...writer,
    path: "z/delete.ts",
    partial: true,
    review: {
      ...writer.review,
      findings: [
        {
          area: "security" as const,
          kind: "loss" as const,
          side: "after" as const,
          startLine: 8,
          endLine: 8,
          comment: "Deleting one account erases every account's saved work.",
        },
      ],
      scores: {
        ...review.scores,
        security: {
          score: 4 as const,
          reason: "Deletes another user's saved work.",
        },
      },
    },
  };
  const differentArea = {
    ...writer,
    path: "src/zzz.ts",
    review: {
      ...writer.review,
      scores: {
        ...fixtureScores(0),
        performance: { score: 3 as const, reason: "The import can stall." },
      },
    },
  };
  changes.push(
    { ...writer, path: "tests/z.ts" },
    differentArea,
    {
      ...writer,
      path: "cli/start.ts",
      review: { ...writer.review, scores: fixtureScores(1) },
    },
    missing,
    danger,
  );
  const evidence = await synthesise(changes);
  expect(await synthesise(changes.reverse())).toEqual(evidence);
  expect(evidence.largestFolders?.[0]).toEqual({ folder: "src", files: 1501 });
  expect(evidence.findingsByKind).toEqual({ loss: 1 });
  expect(
    evidence.changes.find((row) => row.path === "cli/start.ts"),
  ).not.toHaveProperty("findings");
  expect(evidence.changes[0]).toMatchObject({
    path: danger.path,
    severity: "dangerous",
    partial: true,
    findings: [
      {
        area: "security",
        score: 4,
        reason: "Deleting one account erases every account's saved work.",
        kind: "loss",
        side: "after",
        startLine: 8,
        endLine: 8,
      },
      { area: "correctness", score: 3, reason: "The return type changed." },
    ],
  });
  expect(evidence.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: "src/zzz.ts", severity: "risky" }),
      expect.objectContaining({ path: "tests/z.ts", severity: "risky" }),
      expect.objectContaining({ path: "cli/start.ts", severity: "low" }),
      expect.objectContaining({
        path: missing.path,
        unavailable: missing.unavailable,
      }),
    ]),
  );
  expect(
    evidence.changes.every((row) => !("patch" in row) && !("review" in row)),
  ).toBe(true);
  expect(evidence.partial).toBe(true);
  expect(evidence.coverage).toEqual({
    listed: 1505,
    reviewed: 1504,
    groupedFiles: 1504,
    partialDiffs: 1,
    listTruncated: false,
    digest: {
      bySeverity: { risky: 1502, dangerous: 1, unavailable: 1, low: 1 },
      omittedFileDetails: 1505 - evidence.changes.length,
      omittedSeriousFiles:
        1503 -
        evidence.changes.filter(
          (row) =>
            "severity" in row &&
            (row.severity === "risky" || row.severity === "dangerous"),
        ).length,
    },
  });
  expect(evidence.coverage.digest?.omittedFileDetails).toBeGreaterThan(0);
});

it("summarises the bulk of a large clean change without feeding the final model a list of manufactured findings", async () => {
  const changes = Array.from({ length: 1000 }, (_, i) => ({
    ...writer,
    path: `${i < 800 ? "src/commands" : "examples"}/${i}.ts`,
    review: {
      summary: "Switches callers to the renamed setup command.",
      scores: fixtureScores(0),
      findings: [],
    },
  }));
  const evidence = await synthesise(changes);
  expect(evidence.largestFolders).toEqual([
    { folder: "src/commands", files: 800 },
    { folder: "examples", files: 200 },
  ]);
  expect(evidence.coverage.digest?.bySeverity).toEqual({ ok: 1000 });
  expect(evidence.changes.some((row) => row.path.startsWith("examples/"))).toBe(
    true,
  );
  expect(
    evidence.changes.every((row) => "summary" in row && !("findings" in row)),
  ).toBe(true);
});

it("keeps an independent change in the PR digest even after hundreds of similar edits in the same folder", async () => {
  const routine = {
    ...writer.review,
    summary: "Switches callers to the renamed setup command.",
    scores: fixtureScores(0),
  };
  const changes = Array.from({ length: 600 }, (_, i) => ({
    ...writer,
    path: `cli/caller-${i}.ts`,
    review: routine,
  }));
  const migration = {
    ...writer,
    path: "cli/upgrade.ts",
    review: {
      ...routine,
      summary: "Migrates saved workspaces on the first launch after upgrading.",
    },
  };
  const evidence = await synthesise([...changes, migration]);
  expect(evidence.coverage.digest?.omittedFileDetails).toBeGreaterThan(0);
  expect(evidence.changes).toContainEqual(
    expect.objectContaining({
      path: migration.path,
      summary: migration.review.summary,
    }),
  );
});

it("bounds escaped JSON even for oversized metadata, fields and paths with identical ends", async () => {
  const text = '\u0000"\\💡'.repeat(8000);
  const paths = ["A", "B"].map(
    (middle) => `dir/${text}${middle}${text}/end.ts`,
  );
  const changes = paths.map((path) => ({
    ...writer,
    path,
    previousPath: `${path}.old`,
    status: text,
    patch: text,
    review: {
      ...writer.review,
      summary: text,
      scores: {
        ...review.scores,
        correctness: { score: 4 as const, reason: text },
      },
    },
  }));
  const pr = {
    ...details,
    title: "\0".repeat(256),
    description: "\0".repeat(3200),
    commits: {
      truncated: false,
      items: Array.from({ length: 20 }, () => ({
        id: "0",
        message: "\0".repeat(240),
      })),
    },
  };
  const evidence = await synthesise(changes, pr, undefined, "commit");
  expect(evidence.changes).toHaveLength(2);
  expect(new Set(evidence.changes.map((row) => row.path)).size).toBe(2);
  for (const row of evidence.changes) {
    expect(row.path).toMatch(/^dir\/.*…\[\w+\]….*\/end\.ts$/su);
    expect(row.path.length).toBeLessThan(200);
    expect(row.previousPath?.length).toBeLessThan(200);
    expect(row).not.toHaveProperty("patch");
  }
  expect(evidence.coverage).toMatchObject({
    metadataPartial: true,
    digest: { omittedFileDetails: 0, bySeverity: { dangerous: 2 } },
  });
  expect((await synthesise([], pr)).coverage.metadataPartial).toBeUndefined();
});

it("selects the profile before sampling, including unavailable files and an incomplete listing", async () => {
  const guide = {
    ...writer,
    path: "guide.md",
    patch: "+".repeat(40_000),
    review: {
      ...writer.review,
      scores: {
        completeness: {
          score: 3 as const,
          reason: "The guide sends readers to a setup step it removes.",
        },
        clarity: { score: 0 as const, reason: "Clear instructions." },
        safety: { score: 0 as const, reason: "Read-only command." },
      },
    },
  };
  const docs = [guide, { ...missing, path: "guide.txt" }];
  const evidence = await synthesise(docs);
  expect(evidence.profile).toBe("document");
  expect(evidence.changes[0]).toMatchObject({
    severity: "risky",
    findings: [{ area: "completeness", score: 3 }],
  });
  const missingDocs = Array.from({ length: 1000 }, (_, i) => ({
    ...missing,
    path: `docs/${i}.md`,
  }));
  const mixed = await synthesise([
    ...missingDocs,
    guide,
    { ...missing, path: "docs/zzz.ts" },
  ]);
  expect(mixed.changes.map((row) => row.path)).not.toContain("docs/zzz.ts");
  expect(mixed.profile).toBe("mixed");
  expect(
    (
      await synthesise(docs, {
        ...details,
        files: { items: [], truncated: true },
      })
    ).profile,
  ).toBe("mixed");
  expect((await synthesise([])).profile).toBe("mixed");
});

it.each(["commit", "whole PR"] as const)(
  "uses the configuration rubric for a settings-only %s, and the combined rubric when guidance accompanies it",
  async (scope) => {
    const settings = { ...missing, path: ".dockerignore" };
    const guide = { ...missing, path: "deploy.md" };
    for (const [changes, expected] of [
      [[settings], "configuration"],
      [[settings, guide], "mixed"],
    ] as const) {
      const assess = vi.fn(async (_: PullEvidence) => review);
      await synthesisePull(
        details,
        [...changes],
        assess,
        new AbortController().signal,
        scope,
      );
      expect(assess).toHaveBeenCalledWith(
        expect.objectContaining({ scope, profile: expected }),
      );
    }
  },
);

it("publishes no numeric rating without any scored file evidence, even in a digest or an empty list", async () => {
  const unscored = {
    ...writer,
    patch: "x".repeat(maxPullEvidenceBytes),
    review: { ...writer.review, scores: fixtureScores(null) },
  };
  for (const changes of [
    [unscored, missing],
    [{ ...unscored, patch: "+small" }],
    [missing],
    [
      {
        path: "only.ts",
        status: "added",
        partial: false,
        reviewFailed: true,
      } as const,
    ],
    [],
  ]) {
    for (const score of [0, 4] as const) {
      const report = await synthesisePull(
        details,
        changes,
        async (evidence) => {
          expect(evidence.highestFileScore).toBeNull();
          return { ...review, scores: fixtureScores(score) };
        },
        new AbortController().signal,
      );
      expect(report.level).toBe("unrated");
      expect(
        Object.values(report.scores).every(({ score }) => score === null),
      ).toBe(true);
    }
  }
});

const unknown = { score: null, reason: "The consumer is not shown." };
const guide = {
  ...writer,
  path: "guide.md",
  review: {
    ...writer.review,
    scores: {
      safety: unknown,
      completeness: {
        score: 2 as const,
        reason:
          "The removed step forces readers to configure the client manually.",
      },
      clarity: unknown,
    },
  },
};
const settings = {
  ...writer,
  path: "deploy.yml",
  review: {
    ...writer.review,
    scores: {
      validity: unknown,
      exposure: unknown,
      operations: {
        score: 3 as const,
        reason: "The service no longer starts on the supported hosts.",
      },
      compatibility: unknown,
    },
  },
};
const inflated: PullReport = {
  model: "chosen",
  summary:
    "Records are deleted.\n\nThe service removes all records on startup.",
  level: "dangerous",
  scores: {
    ...fixtureScores(null),
    correctness: { score: 4, reason: "All records are deleted." },
  },
};

it("doesn't replace a broad direct overview with the strongest file when the combined score is unsupported", async () => {
  const files = Array.from({ length: 10 }, (_, i) => ({
    ...writer,
    path: `caller-${i}.ts`,
  }));
  await expect(
    synthesisePull(
      details,
      files,
      async () => inflated,
      new AbortController().signal,
    ),
  ).rejects.toBeInstanceOf(UnsupportedAggregateRating);
});

it.each([1, 10])(
  "preserves the source bullets when a %i-file commit shows a file or PR explanation instead of a combined assessment",
  async (count) => {
    const fileSummary =
      "- Writers return IDs.\n- Existing records receive IDs on startup.";
    const tipSummary =
      "- Callers now use IDs.\n- Operators can export records by ID.";
    const file = {
      ...writer,
      review: { ...writer.review, summary: fileSummary },
    };
    for (const tip of [
      undefined,
      { ...review, scores: fixtureScores(0), summary: tipSummary },
    ]) {
      const result = await synthesisePull(
        details,
        Array.from({ length: count }, (_, index) => ({
          ...file,
          path: `writer-${index}.ts`,
        })),
        async () => inflated,
        new AbortController().signal,
        "commit",
        0,
        tip,
      );
      expect(result.summary).toContain(`\n\n${tip ? tipSummary : fileSummary}`);
    }
  },
);

it.each(["whole PR", "commit"] as const)(
  "bounds an overstated %s by its own full file ratings, retaining supported reasons and rubric",
  async (scope) => {
    for (const { files, profile, level, ceiling, reason } of [
      {
        files: [guide],
        profile: "document",
        level: "medium",
        ceiling: 2,
        reason: guide.review.scores.completeness.reason,
      },
      {
        files: [settings],
        profile: "configuration",
        level: "risky",
        ceiling: 3,
        reason: settings.review.scores.operations.reason,
      },
      {
        files: [
          guide,
          { ...settings, patch: "x".repeat(maxPullEvidenceBytes) },
        ],
        profile: "mixed",
        level: "risky",
        ceiling: 3,
        reason: settings.review.scores.operations.reason,
      },
    ] as const) {
      const result = await synthesisePull(
        details,
        [...files],
        async (evidence) => {
          expect(evidence.highestFileScore).toBe(ceiling);
          return inflated;
        },
        new AbortController().signal,
        scope,
      );
      expect(result).toMatchObject({ level, model: inflated.model });
      expect(isReviewNarrative(result.summary)).toBe(true);
      expect(isRiskScores(result.scores, profile)).toBe(true);
      expect(overallRisk(result.scores)).toBe(result.level);
      expect(JSON.stringify(result)).not.toContain("deleted");
      expect(
        Object.values(result.scores).some((area) =>
          area.reason.includes(reason),
        ),
      ).toBe(true);
    }
  },
);

it("uses the weighted file rating rather than its highest meter, without erasing a supported meter or treating the ceiling as a target", async () => {
  const file = {
    ...writer,
    review: {
      ...writer.review,
      scores: {
        ...fixtureScores(0),
        performance: {
          score: 2 as const,
          reason: "The import times out unless split into smaller batches.",
        },
      },
    },
  };
  const generate = (aggregate: PullReport) =>
    synthesisePull(
      details,
      [file],
      async () => aggregate,
      new AbortController().signal,
    );
  expect(await generate(inflated)).toMatchObject({
    level: "low",
    scores: file.review.scores,
  });
  const mitigated = {
    ...review,
    scores: fixtureScores(0),
    summary:
      "The caller splits the import into batches.\n\nEach batch fits under the new timeout.",
  };
  expect(await generate(mitigated)).toMatchObject({
    ...mitigated,
    level: "ok",
  });
});

it("does not return an assessment cancelled during synthesis", async () => {
  const controller = new AbortController();
  await expect(
    synthesisePull(
      details,
      [writer],
      async () => {
        controller.abort();
        return review;
      },
      controller.signal,
    ),
  ).rejects.toThrow();
});

it("hands the anchored minimum to the commit reviewer even in a digest, and never manufactures a grade from it", async () => {
  const cause = {
    ...writer,
    patch: "@@ -1 +1 @@\n-return record;\n+return record.id;",
    review: {
      ...writer.review,
      findings: [
        {
          area: "correctness",
          kind: "failure",
          side: "after",
          startLine: 1,
          endLine: 1,
          comment: "Existing readers cannot load the returned record.",
        } as const,
      ],
    },
  };
  const caller = {
    ...cause,
    path: "writer/consumer.ts",
    patch: `@@ -1 +1 @@\n-keep(record);\n+discard(record);${" ".repeat(maxPullEvidenceBytes)}`,
  };
  const generate = (
    score: 0 | 3 | 4 | null,
    checkedPaths: string[],
    line = "+1",
  ) =>
    synthesisePull(
      details,
      [caller, cause],
      async (evidence) => {
        expect(evidence.coverage.digest).toBeDefined();
        expect(evidence.commitMinimum).toMatchObject({
          score: 3,
          path: cause.path,
          finding: cause.review.findings[0],
          excerpt: expect.stringContaining("+return record.id;"),
        });
        return parsePullReport(
          JSON.stringify({
            summary: review.summary,
            scores: fixtureScores(score),
            checkedPaths,
            ...(score === 4 && { escalation: { path: caller.path, line } }),
          }),
          reviewBudget("commit"),
          "code",
          evidence,
        );
      },
      new AbortController().signal,
      "commit",
      0,
      { ...review, scores: fixtureScores(0) },
    );
  await expect(generate(3, [cause.path])).resolves.toMatchObject({
    level: "risky",
  });
  await expect(generate(4, [cause.path, caller.path])).resolves.toMatchObject({
    level: "dangerous",
  });
  await expect(
    generate(null, [cause.path, caller.path]),
  ).resolves.toMatchObject({ level: "unrated" });
  await expect(generate(0, [cause.path])).rejects.toBeInstanceOf(
    ReviewFormatError,
  );
  for (const paths of [[cause.path], [cause.path, "not-reviewed.ts"]])
    await expect(generate(4, paths)).rejects.toBeInstanceOf(ReviewFormatError);
  await expect(
    generate(4, [cause.path, caller.path], "+77"),
  ).rejects.toBeInstanceOf(ReviewFormatError);
});
