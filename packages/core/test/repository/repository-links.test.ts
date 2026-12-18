import { expect, it } from "vitest";
import {
  azureFileSelectionUrl,
  commitUrl,
  createPullUrl,
  isRepositoryPageUrl,
  parsePullRequestUrl,
  preparePullDiffLink,
  pullRequestUrl,
  sourceLineUrl,
} from "../../src/repository/index";

it.each([
  [
    "https://github.com/example/repo",
    "compare/release%2F1...fix%2Fa%23b?quick_pull=1&title=Keep+A+%26+B",
    "body",
  ],
  [
    "https://gitlab.com/example/team/repo",
    "-/merge_requests/new?merge_request%5Bsource_branch%5D=fix%2Fa%23b&merge_request%5Btarget_branch%5D=release%2F1&merge_request%5Btitle%5D=Keep+A+%26+B",
    "merge_request[description]",
  ],
  [
    "https://dev.azure.com/example/project/_git/repo",
    "pullrequestcreate?sourceRef=fix%2Fa%23b&targetRef=release%2F1&title=Keep+A+%26+B",
    "description",
  ],
])("opens only the canonical new request form on %s", (repo, path, field) => {
  const url = createPullUrl(repo, "fix/a#b", "release/1", "Keep A & B");
  expect.assert(url);
  expect(url).toBe(`${repo}/${path}`);
  expect(isRepositoryPageUrl(new URL(url).href)).toBe(true);
  const draft = createPullUrl(repo, "fix/a#b", "release/1", "Keep A & B", [
    "Recover A & B.",
    "Keep 100% of edits.",
  ]);
  expect.assert(draft);
  const form = new URL(draft);
  expect(form.searchParams.get(field)).toBe(
    "- Recover A & B.\n- Keep 100% of edits.",
  );
  expect(isRepositoryPageUrl(form.href)).toBe(true);
  for (const invalid of [
    "plain prose",
    "- First\n/close",
    "- A\n- B\n- C\n- D",
    `- ${"a".repeat(121)}`,
  ]) {
    form.searchParams.set(field, invalid);
    expect(isRepositoryPageUrl(form.href)).toBe(false);
  }
  expect(isRepositoryPageUrl(`${url}&body=private`)).toBe(false);
  expect(isRepositoryPageUrl(`${url}#private`)).toBe(false);
  expect(isRepositoryPageUrl(url.replace(".com/", ".com.invalid/"))).toBe(
    false,
  );
  const plain = createPullUrl(repo, "topic", "main");
  expect.assert(plain);
  expect(isRepositoryPageUrl(plain)).toBe(true);
  expect(createPullUrl(repo, "topic", "main", "Bad\nline")).toBe(plain);
  expect(createPullUrl(repo, "../topic", "main")).toBeUndefined();
});

it("requires one GitHub comparison separator and preserves dots in branch names", () => {
  const compare = "https://github.com/example/repo/compare/";
  expect(isRepositoryPageUrl(`${compare}release.1...fix.2?quick_pull=1`)).toBe(
    true,
  );
  for (const refs of ["main", "...topic", "main...", "main...a...b"])
    expect(isRepositoryPageUrl(`${compare}${refs}?quick_pull=1`)).toBe(false);
  expect(isRepositoryPageUrl(`${compare}${"a...".repeat(10000)}b`)).toBe(false);
});

it.each([
  "https://github.com/example/repo",
  "https://gitlab.com/example/team/repo",
  "https://dev.azure.com/example/project/_git/repo",
])(
  "opens reviewed source only at a canonical line pinned to a commit on %s",
  (repo) => {
    const head = "a".repeat(40);
    const url = sourceLineUrl(repo, head, "src/save #1.ts", 12);
    expect.assert(url);
    expect(isRepositoryPageUrl(url)).toBe(true);
    expect(url).toContain(head);
    expect(isRepositoryPageUrl(url.replace(head, "main"))).toBe(false);
    expect(isRepositoryPageUrl(`${url}?redirect=elsewhere`)).toBe(false);
    expect(sourceLineUrl(repo, head, "../settings", 2)).toBeUndefined();
    expect(sourceLineUrl(repo, "main", "src/editor.ts", 2)).toBeUndefined();
  },
);

it("opens SHA-256 source and commit links only on GitLab", () => {
  const sha = "ab".repeat(32);
  const gitlab = "https://gitlab.com/group/subgroup/project";
  expect(commitUrl(gitlab, sha)).toBe(`${gitlab}/-/commit/${sha}`);
  const source = sourceLineUrl(gitlab, sha, "src/run", 2);
  expect.assert(source);
  expect(source).toBe(`${gitlab}/-/blob/${sha}/src/run#L2`);
  expect(isRepositoryPageUrl(`${gitlab}/-/commit/${sha}`)).toBe(true);
  expect(isRepositoryPageUrl(source)).toBe(true);
  for (const repo of [
    "https://github.com/example/repo",
    "https://dev.azure.com/org/proj/_git/repo",
  ]) {
    expect(commitUrl(repo, sha)).toBeUndefined();
    expect(sourceLineUrl(repo, sha, "src/run", 2)).toBeUndefined();
    expect(isRepositoryPageUrl(`${repo}/commit/${sha}`)).toBe(false);
    expect(isRepositoryPageUrl(`${repo}/blob/${sha}/src/run#L2`)).toBe(false);
  }
});

it("opens a nested GitLab project, MR, commit and selected diff line, never forwarding a comment", async () => {
  const project = "https://gitlab.com/example/team/project";
  const pull = `${project}/-/merge_requests/12`;
  expect(pullRequestUrl(project, 12)).toBe(pull);
  expect(parsePullRequestUrl(pull)).toEqual({
    repository: project,
    number: 12,
  });
  const sha = "9a".repeat(20);
  const commit = `${project}/-/commit/${sha}`;
  expect(commitUrl(project, sha)).toBe(commit);
  for (const url of [project, pull, commit])
    expect(isRepositoryPageUrl(url)).toBe(true);
  const link = await preparePullDiffLink(pull, {
    path: "src/test #1.ts",
    patch: "@@ -8,2 +12,2 @@\n-old\n+new\n same",
  });
  for (const [side, line, anchor] of [
    ["before", 8, "8"],
    ["after", 12, "A12"],
    ["after", 13, "9"],
  ] as const) {
    const url = link({ side, start: line, end: line + 1 });
    expect(url).toBe(`${pull}/diffs#line_5200556b1_${anchor}`);
    expect(isRepositoryPageUrl(url)).toBe(true);
    expect(isRepositoryPageUrl(`${url}?private=1`)).toBe(false);
  }
  for (const url of [
    `${project}/-/settings`,
    `${project}/-/commit/main`,
    `${pull}/edit`,
    pull.replace("gitlab.com", "gitlab.com.example"),
  ])
    expect(isRepositoryPageUrl(url)).toBe(false);
});

it("links the correct GitHub diff side and range without including a comment body", async () => {
  const pull = "https://github.com/example/project/pull/12";
  const anchor = `${pull}/files#diff-fae7d8099965146f0813f06304bc1e14103bc5691fd288952be74f4ae2aa4f56`;
  const link = await preparePullDiffLink(pull, {
    path: "src/test #1.ts",
    patch: "",
  });
  for (const [side, end, suffix] of [
    ["before", 14, "L12-L14"],
    ["after", 12, "R12"],
  ] as const) {
    const url = link({
      side,
      start: 12,
      end,
    });
    expect(url).toBe(anchor + suffix);
    expect(isRepositoryPageUrl(url)).toBe(true);
    expect(isRepositoryPageUrl(`${url}?next=elsewhere`)).toBe(false);
    expect(
      isRepositoryPageUrl(url.replace("github.com", "github.com.example.org")),
    ).toBe(false);
  }
});

it("encodes Azure filenames as data, and opens only the file for Before lines", async () => {
  const pull =
    "https://dev.azure.com/example/R%26D/_git/Project/pullrequest/23";
  const path = "/src/R&D #3.ts";
  const link = await preparePullDiffLink(pull, {
    path,
    patch: "@@ -7,3 +7,3 @@\n-old\n+new\n two\n three\r\n",
  });
  for (const side of ["before", "after"] as const) {
    const url = link({ side, start: 7, end: 9 });
    const query = new URL(url).searchParams;
    expect(query.get("path")).toBe(path);
    expect(query.get("line")).toBe(side === "before" ? null : "7");
    expect(query.get("lineEnd")).toBe(side === "before" ? null : "9");
    expect(query.get("lineEndColumn")).toBe(side === "before" ? null : "6");
    expect(isRepositoryPageUrl(url)).toBe(true);
    expect(isRepositoryPageUrl(`${url}&redirect=https://example.org`)).toBe(
      false,
    );
    expect(isRepositoryPageUrl(url.replace("_a=files", "_a=settings"))).toBe(
      false,
    );
  }
});

it("links whole Azure file lines at the exact diff-side commit, including before a rename", () => {
  const repo = "https://dev.azure.com/example/R%26D/_git/Project";
  const pull = `${repo}/pullrequest/23`;
  const file = {
    path: "/src/New & improved#.ts",
    previousPath: "src/Old name.ts",
    commits: { before: "a".repeat(40), after: "b".repeat(40) },
    patch:
      "@@ -7 +7,3 @@\n-old\r\n+first\n+second\n+last \u{1f986}\n\\ No newline at end of file",
  };
  for (const [side, last, expectedPath] of [
    ["before", 7, "/src/Old name.ts"],
    ["after", 9, file.path],
  ] as const) {
    const url = azureFileSelectionUrl(pull, file, {
      side,
      start: 7,
      end: last,
    });
    expect.assert(url);
    const viewer = new URL(url);
    expect(viewer.origin + viewer.pathname).toBe(repo);
    expect(Object.fromEntries(viewer.searchParams)).toEqual({
      _a: "contents",
      path: expectedPath,
      version: `GC${file.commits[side]}`,
      line: "7",
      lineEnd: String(last),
      lineStartColumn: "1",
      lineEndColumn: side === "before" ? "4" : "8",
      lineStyle: "plain",
    });
    expect(isRepositoryPageUrl(viewer.href)).toBe(true);
    for (const invalid of [
      `${viewer.href}&redirect=elsewhere`,
      viewer.href.replace("version=GC", "version=GB"),
      viewer.href.replace("dev.azure.com", "dev.azure.com.example.org"),
      viewer.href.replace("_git", "_apis"),
    ])
      expect(isRepositoryPageUrl(invalid)).toBe(false);
  }
  const range = { side: "after", start: 1, end: 1 } as const;
  expect(
    azureFileSelectionUrl(pull, { path: file.path, patch: file.patch }, range),
  ).toBeUndefined();
  expect(
    azureFileSelectionUrl(pull, { ...file, commits: { after: "main" } }, range),
  ).toBeUndefined();
  expect(
    azureFileSelectionUrl(
      "https://github.com/example/repo/pull/23",
      file,
      range,
    ),
  ).toBeUndefined();
});

it.each([
  "https://github.com/example/project",
  "https://dev.azure.com/example/R%26D/_git/Project",
])(
  "opens the repository homepage at %s without allowing arbitrary links",
  (url) => {
    expect(isRepositoryPageUrl(url)).toBe(true);
    for (const invalid of [
      `${url}/settings`,
      `${url}?redirect=elsewhere`,
      `${url}#fragment`,
      url.replace("https://", "https://user@"),
      url.replace(".com/", ".com.example.test/"),
    ])
      expect(isRepositoryPageUrl(invalid)).toBe(false);
  },
);

it("allows only canonical provider PR links to open outside the desktop app", () => {
  const github = "https://github.com/example/project";
  const azure = "https://dev.azure.com/example/R%26D/_git/Project";
  expect(isRepositoryPageUrl(pullRequestUrl(github, 12))).toBe(true);
  expect(isRepositoryPageUrl(pullRequestUrl(azure, 23))).toBe(true);
  for (const url of [
    `${github}/pullrequest/12`,
    `${github}/pull/12?redirect=elsewhere`,
    `${github}/pull/%2F12`,
    `${azure}/pull/23`,
    "https://github.com.example.test/example/project/pull/12",
    "https://user@github.com/example/project/pull/12",
    "file:///example/project/pull/12",
  ])
    expect(isRepositoryPageUrl(url)).toBe(false);
});

it.each([
  "https://github.com/example/project",
  "https://dev.azure.com/example/R%26D/_git/Project",
])(
  "links full commit IDs on %s without allowing arbitrary navigation",
  (repository) => {
    const hash = "1234abcd".repeat(5);
    const url = `${repository}/commit/${hash}`;
    expect(commitUrl(repository, hash)).toBe(url);
    expect(isRepositoryPageUrl(url)).toBe(true);
    expect(commitUrl(repository, "main")).toBeUndefined();
    for (const invalid of [
      url.slice(0, -1),
      `${url}?redirect=elsewhere`,
      `${url}#fragment`,
      `${url}/files`,
      url.replace("https://", "https://user@"),
      `https://example.test/a/b/commit/${hash}`,
    ])
      expect(isRepositoryPageUrl(invalid)).toBe(false);
  },
);
