import { expect, it } from "vitest";
import { isPullRequestUrl, pullRequestUrl } from "../src/repositories";

it("allows only canonical provider PR links to open outside the desktop app", () => {
  const github = "https://github.com/example/project";
  const azure = "https://dev.azure.com/example/R%26D/_git/Project";
  expect(isPullRequestUrl(pullRequestUrl(github, 12))).toBe(true);
  expect(isPullRequestUrl(pullRequestUrl(azure, 23))).toBe(true);
  for (const url of [
    `${github}/pullrequest/12`,
    `${github}/pull/12?redirect=elsewhere`,
    `${github}/pull/%2F12`,
    `${azure}/pull/23`,
    "https://github.com.example.test/example/project/pull/12",
    "https://user@github.com/example/project/pull/12",
    "file:///example/project/pull/12",
  ])
    expect(isPullRequestUrl(url)).toBe(false);
});
