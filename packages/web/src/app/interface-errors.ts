import { activityLog } from "@workspace/core/activity-log";

export const webActivity = activityLog("web");

export function recordInterfaceError(cause: unknown) {
  webActivity("interfaceError")("failed", undefined, cause);
}

export function listenForInterfaceErrors(
  target: Pick<Window, "addEventListener">,
) {
  target.addEventListener("error", (event) =>
    recordInterfaceError(event.error),
  );
  target.addEventListener("unhandledrejection", (event) =>
    webActivity("unhandledRejection")("failed", undefined, event.reason),
  );
}
