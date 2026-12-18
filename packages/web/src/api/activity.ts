import {
  type Activity,
  failureOutcome,
  pullDiagnosticKey,
} from "@workspace/core/activity-log";
import type { ApiClient } from "@workspace/core/contracts";
import {
  RepositoryAccessError,
  RepositoryError,
} from "@workspace/core/repositories";
import { webActivity } from "../app/interface-errors";
import { HttpError } from "./http";

export { webActivity } from "../app/interface-errors";

export function webPullActivity(
  action: Activity,
  url: unknown,
  number: unknown,
) {
  return webActivity(
    action,
    webActivity.enabled() ? pullDiagnosticKey(action, url, number) : undefined,
  );
}

// The renderer can reject a payload after HTTP 200 or a successful IPC reply.
export function loggedWebClient(api: ApiClient): ApiClient {
  function wrap<Args extends unknown[], T>(
    action: Activity,
    fn: (...args: Args) => Promise<T>,
  ) {
    return async (...args: Args) => {
      const finish = webPullActivity(action, args[0], args[1]);
      try {
        const result = await fn.apply(api, args);
        finish(
          action === "checkGitHubSignIn" && result === false
            ? "pending"
            : "completed",
        );
        return result;
      } catch (error) {
        const status =
          error instanceof HttpError
            ? error.status
            : error instanceof RepositoryError &&
                "httpStatus" in error &&
                typeof error.httpStatus === "number"
              ? error.httpStatus
              : undefined;
        finish(
          error instanceof RepositoryAccessError ||
            status === 401 ||
            status === 403
            ? "denied"
            : failureOutcome(error),
          status,
          error,
        );
        throw error;
      }
    };
  }
  return {
    status: wrap("status", api.status),
    signIn: wrap("signIn", api.signIn),
    signOut: wrap("signOut", api.signOut),
    startGitHubSignIn: wrap("startGitHubSignIn", api.startGitHubSignIn),
    checkGitHubSignIn: wrap("checkGitHubSignIn", api.checkGitHubSignIn),
    cancelGitHubSignIn: wrap("cancelGitHubSignIn", api.cancelGitHubSignIn),
    testConnection: wrap("testConnection", api.testConnection),
    getPreferences: wrap("getPreferences", api.getPreferences),
    updatePreferences: wrap("updatePreferences", api.updatePreferences),
    listReviewModels: wrap("listReviewModels", api.listReviewModels),
    setReviewConcurrency: wrap(
      "setReviewConcurrency",
      api.setReviewConcurrency,
    ),
    connectRepository: wrap("connectRepository", api.connectRepository),
    removeRepository: wrap("removeRepository", api.removeRepository),
    clearReviewData: wrap("clearReviewData", api.clearReviewData),
    listBranches: wrap("listBranches", api.listBranches),
    getBranchHead: wrap("getBranchHead", api.getBranchHead),
    getBranchTarget: wrap("getBranchTarget", api.getBranchTarget),
    getBranchComparison: wrap("getBranchComparison", api.getBranchComparison),
    generatePullDraft: wrap("generatePullDraft", api.generatePullDraft),
    reviewBranch: (...args) =>
      wrap(
        args[6]?.overviewOnly ? "reviewBranchOverview" : "reviewBranch",
        api.reviewBranch,
      )(...args),
    reviewBranchFile: wrap("reviewBranchFile", api.reviewBranchFile),
    listPullRequests: wrap("listPullRequests", api.listPullRequests),
    getOpenPull: wrap("getOpenPull", api.getOpenPull),
    getPullDetails: wrap("getPullDetails", api.getPullDetails),
    getFileChange: wrap("getFileChange", api.getFileChange),
    getDescriptionImage: wrap("getDescriptionImage", api.getDescriptionImage),
    getInlineComments: wrap("getInlineComments", api.getInlineComments),
    getPullComments: wrap("getPullComments", api.getPullComments),
    getCommitFiles: wrap("getCommitFiles", api.getCommitFiles),
    summarisePull: (...args) => {
      const selection = args[3];
      return wrap(
        selection
          ? "commit" in selection
            ? "reviewCommit"
            : "reviewFile"
          : args[6]?.resumeDescription !== undefined
            ? "checkDescription"
            : args[6]?.overviewOnly
              ? "reviewOverview"
              : "summarisePull",
        api.summarisePull,
      )(...args);
    },
    reviewChat: (...args) =>
      wrap(
        args[2].action === "restart"
          ? "restartConversation"
          : args[2].action === "nameConversation"
            ? "nameConversation"
            : args[2].action === "deleteArchive" ||
                args[2].action === "deleteHistory"
              ? args[2].action
              : "reviewChat",
        api.reviewChat,
      )(...args),
  };
}
