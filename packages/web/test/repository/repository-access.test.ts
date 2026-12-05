import { expect, it } from "vitest";
import { useRepositoryAccess } from "../../src/repository/repository-access";

const gitlab = "https://gitlab.com/group/subgroup/project";
const github = "https://github.com/example/project";
const azure = "https://dev.azure.com/org/proj/_git/repo";

it("reconnects a GitLab subgroup project with its own token, never the active GitHub sign-in", () => {
  const form = useRepositoryAccess(github, () => true);
  expect(form.grant()).toEqual({ url: github, auth: "github" });
  expect(form.usesGitHubSignIn(github)).toBe(true);
  expect(form.usesGitHubSignIn(gitlab)).toBe(false);
  form.selectSaved(`${gitlab}.git`, "token");
  expect(form.needsToken.value).toBe(true);
  expect(form.canReuse.value).toBe(false);
  expect(form.grant).toThrow(/token/i);
  form.token.value = "private-project-token";
  expect(form.grant()).toEqual({
    url: gitlab,
    auth: "token",
    token: "private-project-token",
  });
  form.url.value = `${gitlab}-other`;
  expect(form.token.value).toBe("");
  form.selectSaved(azure, "token");
  expect(form.grant).toThrow(/token/i);
  form.selectSaved(github, "github");
  expect(form.grant()).toEqual({ url: github, auth: "github" });
});

it.each([
  "https://gitlab.company.example/group/proj",
  "http://gitlab.com/group/proj",
  `${gitlab}/-/merge_requests/3`,
  `${gitlab}?access_token=hidden`,
])("does not offer or submit credentials for unsupported address %s", (url) => {
  const form = useRepositoryAccess(url, () => false);
  expect(form.address.value.error).toMatch(/repository URL/i);
  expect(form.needsToken.value).toBe(false);
  expect(form.grant).toThrow();
});
