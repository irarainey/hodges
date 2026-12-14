import type { AnalysisEngine, AuthProvider } from "@workspace/core/contracts";
import {
  connectionRequestTimeoutMs,
  modelRequestDeadline,
} from "@workspace/core/repositories";
import { channels } from "./channels";
import type { RegisterInvoke } from "./command-handlers";
import { type DesktopRequests, isRequestId } from "./requests";

export function abortModelRequests(requests: DesktopRequests) {
  requests.chatReads?.abort();
  requests.chatReads = undefined;
  requests.connectionTest?.controller.abort();
  for (const controller of requests.activeReviews.values()) controller.abort();
}

export function cancelDesktopRequest(requests: DesktopRequests, id: string) {
  requests.activeReviews.get(id)?.abort();
  if (requests.connectionTest?.id === id)
    requests.connectionTest.controller.abort();
  if (requests.preview?.id === id) requests.preview.controller.abort();
  requests.displayReads?.get(id)?.abort();
}

export function registerConnectionTest(
  handle: RegisterInvoke,
  vault: Pick<AuthProvider, "read">,
  service: Pick<AnalysisEngine, "testConnection">,
  requests: DesktopRequests,
) {
  handle(
    channels.test,
    "Connection test did not complete",
    async (owner, id) => {
      if (
        requests.connectionTest ||
        requests.activeReviews.size ||
        !isRequestId(id)
      )
        throw new Error("Invalid or busy");
      const controller = new AbortController();
      const signal = modelRequestDeadline(connectionRequestTimeoutMs).signal(
        controller.signal,
      );
      requests.connectionTest = { id, controller };
      try {
        const credentials = await vault.read();
        if (!credentials) throw new Error("Not signed in");
        signal.throwIfAborted();
        await service.testConnection(
          credentials,
          (text) => {
            if (!signal.aborted && owner.trusted())
              owner.send(channels.text, id, text);
          },
          signal,
        );
        signal.throwIfAborted();
      } finally {
        requests.connectionTest = undefined;
      }
    },
  );
}
