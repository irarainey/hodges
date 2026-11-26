export const channels = {
  connectRepository: "desktop:connect-repository",
  listPullRequests: "desktop:list-pull-requests",
  windowControl: "desktop:window-control",
  status: "desktop:status",
  signIn: "desktop:sign-in",
  startGitHub: "desktop:start-github",
  checkGitHub: "desktop:check-github",
  signOut: "desktop:sign-out",
  test: "desktop:test",
  cancel: "desktop:cancel",
  text: "desktop:text",
} as const;

export type RepositoryReply<T> = { value: T } | { error: string };
