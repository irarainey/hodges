import { channels, type InvokeChannel } from "../ipc/channels";

// Each operation gets its own port. No renderer message chooses a native channel.
export const operations = [
  channels.getDiagnostics,
  channels.chooseDiagnosticFolder,
  channels.updateDiagnostics,
  channels.recordActivity,
  channels.getPreferences,
  channels.updatePreferences,
  channels.listReviewModels,
  channels.reviewConcurrency,
  channels.connectRepository,
  channels.removeRepository,
  channels.clearReviewData,
  channels.listBranches,
  channels.getBranchHead,
  channels.getBranchTarget,
  channels.getBranchComparison,
  channels.generatePullDraft,
  channels.reviewBranch,
  channels.reviewBranchFile,
  channels.listPullRequests,
  channels.getOpenPull,
  channels.getPullDetails,
  channels.getFileChange,
  channels.getDescriptionImage,
  channels.getInlineComments,
  channels.getPullComments,
  channels.getCommitFiles,
  channels.summarisePull,
  channels.reviewChat,
  channels.windowControl,
  channels.status,
  channels.signIn,
  channels.startGitHub,
  channels.copyGitHubUserCode,
  channels.checkGitHub,
  channels.cancelGitHub,
  channels.signOut,
  channels.test,
  channels.cancel,
  "openExternal",
] as const satisfies readonly (
  | InvokeChannel
  | typeof channels.recordActivity
  | typeof channels.cancel
  | "openExternal"
)[];

export const brokerOrigin = "views://desktop";
