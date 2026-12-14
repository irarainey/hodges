import { homedir } from "node:os";
import { join } from "node:path";
import { activityLog } from "@workspace/core/activity-log";
import { githubDeviceUrl, userGuideUrl } from "@workspace/core/contracts";
import { CopilotService } from "@workspace/core/copilot";
import { githubInstallationUrl } from "@workspace/core/github-login";
import { currentPullKey } from "@workspace/core/host-diagnostics";
import { isRepositoryPageUrl } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { registerAccountHandlers } from "../account/handlers";
import { ProfileVault } from "../account/profile-vault";
import { dpapi } from "../account/windows-protection";
import { channels } from "../ipc/channels";
import { type CommandHandler, commandHandlers } from "../ipc/command-handlers";
import { type Delivery, DesktopDocument } from "../ipc/document";
import {
  abortModelRequests,
  cancelDesktopRequest,
  registerConnectionTest,
} from "../ipc/model-requests";
import { type DesktopRequests, isRequestId } from "../ipc/requests";
import { desktopDiagnostics } from "../observability/diagnostics";
import { registerRepositoryHandlers } from "../repository/handlers";

interface NativeActions {
  copyCode(code: string): void;
  chooseFolder(directory: string): Promise<string | null>;
  control(action: unknown): void;
  openExternal(url: string): boolean;
}

export function desktopServices(directory: string, native: NativeActions) {
  const database = new SqliteStore(join(directory, "workspace.sqlite"));
  const log = activityLog("desktop", undefined, currentPullKey);
  const diagnostics = desktopDiagnostics(
    database.scope("diagnostics"),
    join(homedir(), "Hodges", "log"),
    log,
  );
  const service = new CopilotService({
    activity: log,
    stateDirectory: join(directory, "runtime"),
  });
  const vault = new ProfileVault(join(directory, "credentials.bin"), {
    async encrypt(value) {
      return dpapi("Protect", Buffer.from(value));
    },
    async decrypt(bytes) {
      return dpapi("Unprotect", bytes).toString("utf8");
    },
  });
  return {
    log,
    open(deliver: (grant: string, message: Delivery) => void) {
      const commands = new Map<string, CommandHandler>();
      const doc = new DesktopDocument(commands, deliver);
      const requests: DesktopRequests = { activeReviews: new Map() };
      const { handle, handleRepository } = commandHandlers(log, (key, fn) =>
        commands.set(key, fn),
      );
      const reset = registerRepositoryHandlers(
        handleRepository,
        vault,
        service,
        requests,
        database.scope("reviews"),
        database.scope("preferences"),
        log,
        doc.lifetime.signal,
      );
      const cancelLogin = registerAccountHandlers(
        handle,
        vault,
        () => {
          reset();
          abortModelRequests(requests);
        },
        native.copyCode,
      );
      doc.lifetime.signal.addEventListener(
        "abort",
        () => {
          cancelLogin();
          abortModelRequests(requests);
          requests.preview?.controller.abort();
          for (const controller of requests.displayReads?.values() ?? [])
            controller.abort();
        },
        { once: true },
      );
      registerConnectionTest(handle, vault, service, requests);
      handle(
        channels.windowControl,
        "Cannot change the window.",
        async (_, action) => native.control(action),
      );
      handle(
        channels.getDiagnostics,
        "Cannot read diagnostic settings.",
        async () => diagnostics.settings(),
      );
      handle(
        channels.updateDiagnostics,
        "Cannot save diagnostic settings.",
        async (_, input) => diagnostics.update(input),
      );
      handle(
        channels.chooseDiagnosticFolder,
        "Cannot choose diagnostic folder.",
        async () =>
          diagnostics.choose(() =>
            native.chooseFolder(diagnostics.settings().directory),
          ),
      );
      commands.set(channels.cancel, async (_, id) => {
        if (isRequestId(id)) {
          cancelDesktopRequest(requests, id);
          log("cancelRequest")("completed");
        }
      });
      commands.set(channels.recordActivity, async (_, input) =>
        diagnostics.renderer(input),
      );
      commands.set("openExternal", async (_, url) => {
        const finish = log(
          url === userGuideUrl ? "openDocumentation" : "openProviderPage",
        );
        if (
          typeof url !== "string" ||
          !(
            url === userGuideUrl ||
            url === githubDeviceUrl ||
            url === githubInstallationUrl() ||
            isRepositoryPageUrl(url)
          )
        ) {
          finish("denied");
          return {
            desktopError: "This link is not a supported provider page.",
          };
        }
        try {
          if (!native.openExternal(url)) throw new Error("Cannot open link.");
          finish("completed");
        } catch {
          finish("failed");
          return { desktopError: "Cannot open the provider page." };
        }
      });
      return doc;
    },
    close() {
      diagnostics.close();
      database.close();
    },
  };
}
