import type { activityLog } from "@workspace/core/activity-log";
import type { RepositoryReply } from "@workspace/core/contracts";
import { GitHubLoginError } from "@workspace/core/github-login";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import {
  ModelRetryDeferredError,
  ReviewError,
} from "@workspace/core/pull-report";
import {
  PullDetailError,
  RepositoryAccessError,
  RepositoryError,
  RepositoryRateLimitError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { type IpcMainInvokeEvent, ipcMain } from "electron";
import { loggedInvoke } from "../observability/activity";
import { channels, type InvokeChannel } from "./channels";
import type { RegisterRepositoryHandler } from "./requests";

export function trustedHandlers(
  log: ReturnType<typeof activityLog>,
  trusted: (event: IpcMainInvokeEvent) => boolean,
) {
  type Handler = (event: IpcMainInvokeEvent, arg: unknown) => Promise<unknown>;
  function handle(channel: InvokeChannel, errorMessage: string, fn: Handler) {
    ipcMain.handle(channel, async (event, arg: unknown) => {
      const allowed = trusted(event);
      try {
        return await loggedInvoke(log, channel, allowed, arg, () =>
          fn(event, arg),
        );
      } catch (error) {
        // Electron prints rejected invoke handlers to stderr. Return only the
        // public failure; preload restores the rejection for the caller.
        return {
          desktopError: !allowed
            ? "Access denied"
            : error instanceof GitHubLoginError ||
                error instanceof ModelRetryDeferredError
              ? error.message
              : errorMessage,
        };
      }
    });
  }
  // Return expected access denials as UI feedback, not IPC failures.
  const handleRepository: RegisterRepositoryHandler = (
    channel,
    errorMessage,
    fn,
  ) => {
    handle(
      channel,
      errorMessage,
      async (event, input): Promise<RepositoryReply<unknown>> => {
        try {
          return {
            value: await fn(input, (id, progress) => {
              if (trusted(event))
                event.senderFrame?.send(
                  channel === channels.listPullRequests
                    ? channels.listPreview
                    : channel === channels.getPullDetails
                      ? channels.detailPreview
                      : progress === null || typeof progress === "string"
                        ? channels.chatText
                        : channels.progress,
                  id,
                  progress,
                );
            }),
          };
        } catch (error) {
          noteHostFailure(error);
          if (error instanceof PullDetailError)
            return { error: error.message, code: PullDetailError.code };
          if (error instanceof RepositoryAccessError)
            return { error: error.message, reconnect: true };
          if (error instanceof RepositoryRateLimitError)
            return { error: error.message, retryAfterMs: error.retryAfterMs };
          if (error instanceof StaleFileDiffError)
            return { error: error.message, staleFileDiff: true };
          if (error instanceof RepositoryError || error instanceof ReviewError)
            return { error: error.message };
          throw error;
        }
      },
    );
  };
  return { handle, handleRepository };
}

export type RegisterInvoke = ReturnType<typeof trustedHandlers>["handle"];
