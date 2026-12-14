import type { activityLog } from "@workspace/core/activity-log";
import type { RepositoryReply } from "@workspace/core/contracts";
import { GitHubLoginError } from "@workspace/core/github-login";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import {
  ModelRetryDeferredError,
  ReviewError,
} from "@workspace/core/pull-report";
import {
  RepositoryError,
  repositoryErrorReply,
} from "@workspace/core/repositories";
import { loggedInvoke } from "../observability/activity";
import { channels, type InvokeChannel } from "./channels";
import type { RegisterRepositoryHandler } from "./requests";

export interface CommandOwner {
  trusted(): boolean;
  send(channel: string, id: string, value: unknown): void;
}
export type CommandHandler = (
  owner: CommandOwner,
  input: unknown,
) => Promise<unknown>;
export function commandHandlers(
  log: ReturnType<typeof activityLog>,
  register: (channel: InvokeChannel, handler: CommandHandler) => void,
) {
  function handle(
    channel: InvokeChannel,
    errorMessage: string,
    fn: CommandHandler,
  ) {
    register(channel, async (event, arg: unknown) => {
      const allowed = event.trusted();
      try {
        return await loggedInvoke(log, channel, allowed, arg, () =>
          fn(event, arg),
        );
      } catch (error) {
        // Only a public failure crosses the bridge; the caller restores the rejection.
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
              if (event.trusted())
                event.send(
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
          if (error instanceof RepositoryError)
            return repositoryErrorReply(error);
          if (error instanceof ReviewError) return { error: error.message };
          throw error;
        }
      },
    );
  };
  return { handle, handleRepository };
}

export type RegisterInvoke = ReturnType<typeof commandHandlers>["handle"];
