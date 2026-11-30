import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type Activity,
  activityLog,
  consoleSink,
  failureOutcome,
} from "@workspace/core/activity-log";
import { channels } from "./channels";

type Channel = (typeof channels)[keyof typeof channels];
export type InvokeChannel = Exclude<
  Channel,
  | typeof channels.cancel
  | typeof channels.text
  | typeof channels.chatText
  | typeof channels.progress
>;
const actions = {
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
  [channels.listPullRequests]: "listPullRequests",
  [channels.getOpenPull]: "getOpenPull",
  [channels.getPullDetails]: "getPullDetails",
  [channels.getFileChange]: "getFileChange",
  [channels.summarisePull]: "summarisePull",
  [channels.reviewChat]: "reviewChat",
} as const satisfies Record<InvokeChannel, Activity>;

export function desktopLog(directory: string) {
  const file = join(directory, "activity.log");
  let unavailable = false;
  return activityLog("desktop", (line, failure) => {
    consoleSink(line, failure);
    if (unavailable) return;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= 1024 * 1024)
        renameSync(file, `${file}.1`);
      appendFileSync(file, `${line}\n`, { mode: 0o600 });
    } catch {
      unavailable = true;
      console.error(
        "Cannot write the desktop activity log. Continuing with console logging.",
      );
    }
  });
}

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
            : "summarisePull";
  const finish = log(action);
  if (!trusted) {
    finish("denied");
    throw new Error("Access denied");
  }
  try {
    const result = await run();
    if (result && typeof result === "object" && "error" in result)
      finish("failed");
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
}
