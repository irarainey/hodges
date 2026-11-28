import { expect, it } from "vitest";
import {
  commitUrl,
  isRepositoryPageUrl,
  pullRequestUrl,
} from "../src/repositories";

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
