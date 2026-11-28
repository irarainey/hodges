import { expect, it } from "vitest";
import {
  commitUrl,
  isRepositoryPageUrl,
  preparePullDiffLink,
  pullRequestUrl,
} from "../src/repositories";

it("links the correct GitHub diff side and range without including a comment body", async () => {
  const pull = "https://github.com/example/project/pull/12";
  const anchor = `${pull}/files#diff-fae7d8099965146f0813f06304bc1e14103bc5691fd288952be74f4ae2aa4f56`;
  const link = await preparePullDiffLink(pull, "src/test #1.ts");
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
  const link = await preparePullDiffLink(pull, path);
  for (const side of ["before", "after"] as const) {
    const url = link({ side, start: 7, end: 9 });
    const query = new URL(url).searchParams;
    expect(query.get("path")).toBe(path);
    expect(query.get("line")).toBe(side === "before" ? null : "7");
    expect(query.get("lineEnd")).toBe(side === "before" ? null : "9");
    expect(isRepositoryPageUrl(url)).toBe(true);
    expect(isRepositoryPageUrl(`${url}&redirect=https://example.org`)).toBe(
      false,
    );
    expect(isRepositoryPageUrl(url.replace("_a=files", "_a=settings"))).toBe(
      false,
    );
  }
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
