import { parseRepository } from "@workspace/core/repositories";
import { type InjectionKey, inject } from "vue";

type Provider = ReturnType<typeof parseRepository>["provider"];

export const repositoryProviders = {
  github: {
    name: "GitHub",
    token: "GitHub fine-grained token",
    tokenHelp:
      "Requires Pull requests: Read-only. Branch comparisons also require Contents: Read-only.",
  },
  azure: {
    name: "Azure DevOps",
    token: "Azure DevOps personal access token",
    tokenHelp: "Requires Code: Read.",
  },
  gitlab: {
    name: "GitLab",
    token: "GitLab access token",
    tokenHelp:
      "Use read_api (project token for one project, personal for your approvals).",
  },
} as const satisfies Record<
  Provider,
  { name: string; token: string; tokenHelp: string }
>;

const pull = {
  noun: "pull request",
  title: "Pull request",
  short: "PR",
  prefix: "#",
} as const;
const merge = {
  noun: "merge request",
  title: "Merge request",
  short: "MR",
  prefix: "!",
} as const;

export function requestTerms(repository?: string) {
  return repository && parseRepository(repository).provider === "gitlab"
    ? merge
    : pull;
}

export const requestTermsKey: InjectionKey<typeof merge | typeof pull> = Symbol(
  "repository request terms",
);

export const useRequestTerms = () => inject(requestTermsKey, pull);
