export const channels = {
  listReviewModels: "desktop:list-review-models",
  connectRepository: "desktop:connect-repository",
  removeRepository: "desktop:remove-repository",
  listPullRequests: "desktop:list-pull-requests",
  getPullDetails: "desktop:get-pull-details",
  getFileChange: "desktop:get-file-change",
  summarisePull: "desktop:summarise-pull",
  windowControl: "desktop:window-control",
  status: "desktop:status",
  signIn: "desktop:sign-in",
  startGitHub: "desktop:start-github",
  checkGitHub: "desktop:check-github",
  signOut: "desktop:sign-out",
  test: "desktop:test",
  cancel: "desktop:cancel",
  text: "desktop:text",
  progress: "desktop:review-progress",
  reviewConcurrency: "desktop:review-concurrency",
} as const;

export type RepositoryReply<T> = { value: T } | { error: string };
