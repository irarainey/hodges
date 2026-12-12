import type { CachedFileReport, FileReport } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import {
  adjacentFileReviews,
  fileListWindow,
  filterFilesByRisk,
  groupChangedFiles,
  nearbyPreviews,
  summariseFileReviews,
} from "../../../src/review/files/file-list";
import { createFileReviews } from "../../../src/review/files/file-reviews";
import { api, report } from "./fixture";

it("counts files and diff notes separately using only current reviews for the selected PR's eligible files", () => {
  const note = {
    area: "correctness",
    kind: "incorrect",
    side: "after",
    startLine: 1,
    endLine: 1,
    comment: "Returns a stale result.",
  } as const;
  const risky: FileReport = {
    ...report,
    level: "risky",
    scores: fixtureScores(3),
    findings: [note, { ...note, startLine: 3, endLine: 3 }],
  };
  const head = "a".repeat(40);
  const cached = new Map<string, CachedFileReport>();
  for (const [path, saved] of [
    ["a.ts", risky],
    ["b.ts", report],
    ["old.ts", { ...risky, reviewedHead: head, previous: true }],
    ["removed.ts", risky],
    ["rows.csv", risky],
  ] as const)
    cached.set(path, { path, fingerprint: path, report: saved });
  const files = ["a.ts", "b.ts", "old.ts", "pending.ts", "rows.csv"].map(
    (path) => ({ path, status: "modified" }),
  );
  const summary = summariseFileReviews(files, cached);
  expect(summary).toMatchObject({
    eligible: 4,
    reviewed: 2,
    risk: { risky: 1, low: 1 },
    byKind: { incorrect: 2 },
  });
  cached.delete("a.ts");
  expect(summariseFileReviews(files, cached).highest).toBe("low");
  cached.delete("b.ts");
  expect(summariseFileReviews(files, cached).highest).toBeUndefined();
  expect(
    summariseFileReviews(files, cached, "b".repeat(40)).highest,
  ).toBeUndefined();
  expect(summariseFileReviews(files, cached, head).highest).toBe("risky");
  expect(summariseFileReviews(files)).toMatchObject({
    eligible: 4,
    reviewed: 0,
    byKind: {},
  });
});

it("filters by the displayed rating before windowing, without treating unrated or excluded files as low risk", () => {
  const row = (path: string, level?: FileReport["level"]) => ({
    file: { path, status: "added" },
    report: level && { ...report, level },
  });
  const groups = [
    {
      label: "Code",
      ranked: [
        row("a.ts", "dangerous"),
        row("b.ts", "risky"),
        row("c.ts", "low"),
        row("d.ts", "unrated"),
        row("e.ts"),
      ],
    },
    { label: "Images", ranked: [row("icon.svg", "risky")] },
    { label: "Tests", ranked: [row("a.test.ts", "medium")] },
  ];
  const paths = (filter: Parameters<typeof filterFilesByRisk>[1]) =>
    filterFilesByRisk(groups, filter).flatMap((g) =>
      g.ranked.map((r) => r.file.path),
    );
  expect(paths("risky")).toEqual(["b.ts"]);
  expect(paths("medium+")).toEqual(["a.ts", "b.ts", "a.test.ts"]);
  expect(paths("unreviewed")).toEqual(["e.ts", "icon.svg"]);
  expect(paths("unrated")).toEqual(["d.ts"]);
  expect(filterFilesByRisk(groups, "ok")).toEqual([]);
  expect(filterFilesByRisk(groups, "all")).toBe(groups);
});

it("groups by review profile in reading order without losing files or showing empty groups", () => {
  const files = [
    ".dockerignore",
    "settings.yml",
    "feature.ts",
    "README.md",
    "requirements-dev.txt",
    "Main.vue",
    "assets/ICON.SvG",
    "data/values.parquet",
    "print/guide.PDF",
  ].map((path) => ({ path, status: "modified" }));
  expect(groupChangedFiles(files)).toEqual([
    { label: "Code", files: [files[2], files[5]] },
    { label: "Configuration", files: [files[0], files[1], files[4]] },
    { label: "Documentation", files: [files[3]] },
    { label: "Images", files: [files[6]] },
    { label: "Data", files: [files[7]] },
    { label: "PDFs", files: [files[8]] },
  ]);
  expect(groupChangedFiles([files[0]])).toEqual([
    { label: "Configuration", files: [files[0]] },
  ]);
});

it("reveals large file lists on demand, retaining selected rows and reachable collapsed groups", () => {
  const group = (label: string, count: number) => ({
    label,
    ranked: Array.from({ length: count }, (_, i) => ({
      file: { path: `${label}/${i}`, status: "added" },
    })),
  });
  const groups = [group("Code", 490), group("Tests", 10)];
  const first = fileListWindow(groups, [], 50);
  expect(first).toMatchObject({ shown: 50, total: 500 });
  expect(first.groups).toHaveLength(1);
  expect(first.groups[0].rows).toHaveLength(50);
  expect(fileListWindow(groups, [], 100).groups[0].rows).toHaveLength(100);
  expect(fileListWindow(groups, [], 50, "Tests/3").groups[1].rows).toHaveLength(
    4,
  );
  expect(
    fileListWindow(groups, ["Code"], 50).groups.map(
      (group) => group.rows.length,
    ),
  ).toEqual([0, 10]);
  expect(fileListWindow(groups, ["Tests"], 490).groups[1].collapsed).toBe(true);
});

it("separates test sources by directory or runner convention, without moving fixtures, config or lookalike names", () => {
  const tests = [
    "src/__tests__/form.tsx",
    "src/test/kotlin/Account.kt",
    "spec/payments/refund.rb",
    "src\\Payments.Tests\\Refund.cs",
    "Tests/Service.swift",
    "tests/parse.nim",
    "src/calc.spec.ts",
    "src/calc.test.js",
    "test_parser.py",
    "parser_test.go",
    "ParserTest.java",
    "ParserTests.cs",
    "TestParser.cpp",
    "math_unittest.cc",
    "helpers_spec.lua",
    "serializer_test.exs",
    "Parser.Tests.ps1",
    "t/parse.t",
  ];
  const paths = [
    ...tests,
    "src/contest.ts",
    "src/latest.go",
    "special/Parser.java",
    "tests/README.md",
    "tests/data.csv",
    "test/icon.png",
    "tests/tool.config.ts",
    "src/Library.Tests/Library.Tests.csproj",
  ];
  const groups = groupChangedFiles(
    paths.map((path) => ({ path, status: "modified" })),
  );
  expect(
    Object.fromEntries(
      groups.map(({ label, files }) => [label, files.map((file) => file.path)]),
    ),
  ).toEqual({
    Code: ["src/contest.ts", "src/latest.go", "special/Parser.java"],
    Tests: tests,
    Configuration: [
      "tests/tool.config.ts",
      "src/Library.Tests/Library.Tests.csproj",
    ],
    Documentation: ["tests/README.md"],
    Images: ["test/icon.png"],
    Data: ["tests/data.csv"],
  });
});

it("navigates in displayed order, skipping missing and excluded reviews without wrapping", () => {
  const rows = ["z.ts", "queue.ts", "a.ts", "logo.svg", "guide.md"].map(
    (path) => ({
      file: { path, status: "modified" },
      report: path === "queue.ts" ? undefined : report,
    }),
  );
  const first = { path: "z.ts", index: 0 };
  const middle = { path: "a.ts", index: 2 };
  const last = { path: "guide.md", index: 4 };
  expect(adjacentFileReviews(rows, first.path)).toEqual({ next: middle });
  expect(adjacentFileReviews(rows, middle.path)).toEqual({
    previous: first,
    next: last,
  });
  expect(adjacentFileReviews(rows, last.path)).toEqual({ previous: middle });
  expect(adjacentFileReviews(rows.slice(0, 2), first.path)).toEqual({});
  expect(nearbyPreviews(rows)).toEqual([first.path, middle.path, last.path]);
  expect(nearbyPreviews(rows, middle.path)).toEqual([last.path, first.path]);
  expect(nearbyPreviews(rows.map((row) => ({ file: row.file })))).toEqual([
    "z.ts",
    "queue.ts",
    "a.ts",
  ]);
});

it("ranks new and cached reviews worst first without shuffling ties or unscored files", async () => {
  const client = api();
  client.summarisePull.mockResolvedValue({
    ...report,
    level: "dangerous",
    scores: fixtureScores(4),
  });
  const files = ["pending", "first", "unrated", "new", "second", "ok"].map(
    (path) => ({ path, status: "modified" }),
  );
  const cached = [
    { path: "second", report },
    { path: "first", report },
    {
      path: "ok",
      report: { ...report, level: "ok", scores: fixtureScores(0) },
    },
    {
      path: "unrated",
      report: { ...report, level: "unrated", scores: fixtureScores(null) },
    },
  ] as const;
  const reviews = createFileReviews(
    client,
    "repo",
    1,
    cached.map((file) => ({ ...file, fingerprint: file.path })),
    vi.fn(),
  );
  const order = () => reviews.rankFiles(files).map(({ file }) => file.path);
  expect(order()).toEqual([
    "first",
    "second",
    "ok",
    "pending",
    "unrated",
    "new",
  ]);
  const previous = reviews.rankFiles(files);
  await reviews.review("new");
  expect(
    reviews.rankFiles(files, "second", previous).map(({ file }) => file.path),
  ).toEqual(["new", "second", "first", "ok", "pending", "unrated"]);
  expect(order()).toEqual([
    "new",
    "first",
    "second",
    "ok",
    "pending",
    "unrated",
  ]);
  reviews.markPrevious("first");
  expect(reviews.completed.get("first")?.report.previous).toBe(true);
  expect(order()[1]).toBe("first");
});
