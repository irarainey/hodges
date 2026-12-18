import {
  type Activity,
  type activityLog,
  failureOutcome,
  pullDiagnosticKey,
} from "@workspace/core/activity-log";
import {
  hostFinish,
  notedFailureOutcome,
  withHostDiagnostics,
} from "@workspace/core/host-diagnostics";
import { channels, type InvokeChannel } from "../ipc/channels";

const actions = {
  [channels.getDiagnostics]: "getDiagnostics",
  [channels.chooseDiagnosticFolder]: "chooseDiagnosticFolder",
  [channels.updateDiagnostics]: "updateDiagnostics",
  [channels.status]: "status",
  [channels.startGitHub]: "startGitHubSignIn",
  [channels.cancelGitHub]: "cancelGitHubSignIn",
  [channels.checkGitHub]: "checkGitHubSignIn",
  [channels.copyGitHubUserCode]: "copyDeviceCode",
  [channels.signIn]: "signIn",
  [channels.signOut]: "signOut",
  [channels.windowControl]: "windowControl",
  [channels.test]: "testConnection",
  [channels.getPreferences]: "getPreferences",
  [channels.updatePreferences]: "updatePreferences",
  [channels.listReviewModels]: "listReviewModels",
  [channels.reviewConcurrency]: "setReviewConcurrency",
  [channels.connectRepository]: "connectRepository",
  [channels.removeRepository]: "removeRepository",
  [channels.clearReviewData]: "clearReviewData",
  [channels.listBranches]: "listBranches",
  [channels.getBranchHead]: "getBranchHead",
  [channels.getBranchTarget]: "getBranchTarget",
  [channels.getBranchComparison]: "getBranchComparison",
  [channels.generatePullDraft]: "generatePullDraft",
  [channels.reviewBranch]: "reviewBranch",
  [channels.reviewBranchFile]: "reviewBranchFile",
  [channels.listPullRequests]: "listPullRequests",
  [channels.getOpenPull]: "getOpenPull",
  [channels.getPullDetails]: "getPullDetails",
  [channels.getFileChange]: "getFileChange",
  [channels.getDescriptionImage]: "getDescriptionImage",
  [channels.getInlineComments]: "getInlineComments",
  [channels.getPullComments]: "getPullComments",
  [channels.getCommitFiles]: "getCommitFiles",
  [channels.summarisePull]: "summarisePull",
  [channels.reviewChat]: "reviewChat",
} as const satisfies Record<InvokeChannel, Activity>;

export async function loggedInvoke<T>(
  log: ReturnType<typeof activityLog>,
  channel: InvokeChannel,
  trusted: boolean,
  arg: unknown,
  run: () => Promise<T>,
) {
  let action: Activity = actions[channel];
  if (
    trusted &&
    channel === channels.reviewBranch &&
    arg &&
    typeof arg === "object" &&
    "overviewOnly" in arg &&
    arg.overviewOnly === true
  )
    action = "reviewBranchOverview";
  if (trusted && channel === channels.windowControl) {
    switch (arg) {
      case "minimize":
        action = "minimizeWindow";
        break;
      case "toggle-maximize":
        action = "toggleWindowMaximize";
        break;
      case "close":
        action = "closeWindow";
        break;
      case "quit":
        action = "quitApplication";
        break;
    }
  }
  if (
    trusted &&
    channel === channels.summarisePull &&
    arg &&
    typeof arg === "object"
  )
    action =
      "file" in arg
        ? "reviewFile"
        : "commit" in arg
          ? "reviewCommit"
          : "resumeDescription" in arg
            ? "checkDescription"
            : "overviewOnly" in arg
              ? "reviewOverview"
              : "summarisePull";
  const pullKey =
    trusted &&
    log.enabled() &&
    arg &&
    typeof arg === "object" &&
    "url" in arg &&
    "number" in arg
      ? pullDiagnosticKey(action, arg.url, arg.number)
      : undefined;
  return withHostDiagnostics(async () => {
    const finish = hostFinish(log(action, pullKey));
    if (!trusted) {
      finish("denied");
      throw new Error("Access denied");
    }
    try {
      const result = await run();
      if (result && typeof result === "object" && "error" in result)
        finish(
          "reconnect" in result && result.reconnect === true
            ? "denied"
            : notedFailureOutcome(),
        );
      else if (channel === channels.chooseDiagnosticFolder && result === null)
        finish("cancelled");
      else
        finish(
          channel === channels.checkGitHub && result === false
            ? "pending"
            : "completed",
        );
      return result;
    } catch (error) {
      finish(failureOutcome(error), undefined, error);
      throw error;
    }
  }, pullKey);
}
