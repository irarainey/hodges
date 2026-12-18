export const channels = {
  getDiagnostics: "desktop:get-diagnostics",
  chooseDiagnosticFolder: "desktop:choose-diagnostic-folder",
  updateDiagnostics: "desktop:update-diagnostics",
  recordActivity: "desktop:record-activity",
  getPreferences: "desktop:get-preferences",
  updatePreferences: "desktop:update-preferences",
  listReviewModels: "desktop:list-review-models",
  connectRepository: "desktop:connect-repository",
  removeRepository: "desktop:remove-repository",
  clearReviewData: "desktop:clear-review-data",
  listBranches: "desktop:list-branches",
  getBranchHead: "desktop:get-branch-head",
  getBranchTarget: "desktop:get-branch-target",
  getBranchComparison: "desktop:get-branch-comparison",
  generatePullDraft: "desktop:generate-pull-draft",
  reviewBranch: "desktop:review-branch",
  reviewBranchFile: "desktop:review-branch-file",
  listPullRequests: "desktop:list-pull-requests",
  listPreview: "desktop:list-preview",
  getOpenPull: "desktop:get-open-pull",
  getPullDetails: "desktop:get-pull-details",
  detailPreview: "desktop:pull-description",
  getFileChange: "desktop:get-file-change",
  getDescriptionImage: "desktop:get-description-image",
  getInlineComments: "desktop:get-inline-comments",
  getPullComments: "desktop:get-pull-comments",
  getCommitFiles: "desktop:get-commit-files",
  summarisePull: "desktop:summarise-pull",
  reviewChat: "desktop:review-chat",
  chatText: "desktop:chat-text",
  windowControl: "desktop:window-control",
  status: "desktop:status",
  signIn: "desktop:sign-in",
  startGitHub: "desktop:start-github",
  copyGitHubUserCode: "desktop:copy-github-user-code",
  checkGitHub: "desktop:check-github",
  cancelGitHub: "desktop:cancel-github",
  signOut: "desktop:sign-out",
  test: "desktop:test",
  cancel: "desktop:cancel",
  text: "desktop:text",
  progress: "desktop:review-progress",
  reviewConcurrency: "desktop:review-concurrency",
} as const;

type Channel = (typeof channels)[keyof typeof channels];
export type InvokeChannel = Exclude<
  Channel,
  | typeof channels.cancel
  | typeof channels.listPreview
  | typeof channels.recordActivity
  | typeof channels.text
  | typeof channels.detailPreview
  | typeof channels.chatText
  | typeof channels.progress
>;
