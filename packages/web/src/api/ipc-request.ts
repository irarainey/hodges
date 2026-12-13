import type { RepositoryReply } from "@workspace/core/contracts";
import {
  PullDetailError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { providerFailure } from "./provider-failure";

export async function repositoryResult<T>(
  request: Promise<RepositoryReply<T>>,
) {
  const reply = await request;
  if ("value" in reply) return reply.value;
  const provider = providerFailure(reply);
  if (provider) throw provider;
  if (reply.staleFileDiff) throw new StaleFileDiffError(reply.error);
  if (reply.code === PullDetailError.code) throw new PullDetailError();
  throw new Error(reply.error);
}

export async function cancellable<T>(
  signal: AbortSignal,
  run: (register: (cancel: () => void) => void) => Promise<T>,
) {
  signal.throwIfAborted();
  let cancel: (() => void) | undefined;
  try {
    const result = await run((callback) => {
      cancel = callback;
      if (signal.aborted) callback();
      else signal.addEventListener("abort", callback, { once: true });
    });
    signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
  }
}

export async function progressiveRead<T, P>(
  signal: AbortSignal,
  run: (
    register: (cancel: () => void) => void,
    receive?: (value: P) => void,
  ) => Promise<RepositoryReply<T>>,
  checkResult: (result: T) => T,
  checkUpdate: (value: P) => P,
  onUpdate?: (update: P) => void,
) {
  let updateError: Error | undefined;
  const receive =
    onUpdate &&
    ((value: P) => {
      if (signal.aborted || updateError) return;
      try {
        onUpdate(checkUpdate(value));
      } catch (error) {
        updateError =
          error instanceof Error
            ? error
            : new Error("Invalid repository event.");
      }
    });
  const result = await cancellable(signal, (register) =>
    repositoryResult(run(register, receive)),
  );
  if (updateError) throw updateError;
  return checkResult(result);
}
