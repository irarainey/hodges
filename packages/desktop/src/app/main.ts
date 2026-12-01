import { join } from "node:path";
import { activityLog, type FinishActivity } from "@workspace/core/activity-log";
import {
  appName,
  displayName,
  githubDeviceUrl,
  userGuideUrl,
} from "@workspace/core/contracts";
import { CopilotService } from "@workspace/core/copilot";
import { githubInstallationUrl } from "@workspace/core/github-login";
import { isRepositoryPageUrl } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import {
  app,
  BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  protocol,
  screen,
  session,
  shell,
} from "electron";
import { registerAccountHandlers } from "../account/handlers";
import { Vault } from "../account/vault";
import { channels } from "../ipc/channels";
import { trustedHandlers } from "../ipc/main-handlers";
import { type DesktopRequests, isRequestId } from "../ipc/requests";
import { desktopLog } from "../observability/activity";
import { registerRepositoryHandlers } from "../repository/handlers";
import { loadWindowState, saveWindowState } from "../window/state";
import { windowsAppId } from "../window/windows-app-id";
import { webAssets } from "./web-assets";

app.setName(appName);
// Installed APPX windows use the shell's package identity; the ZIP has none.
if (process.platform === "win32" && !process.windowsStore)
  app.setAppUserModelId(windowsAppId);
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true } },
]);
const page = `app://${appName}/index.html`;
let window: BrowserWindow | null = null;
let log = activityLog("desktop");
const requests: DesktopRequests = { activeReviews: new Map() };

function abortModelRequests() {
  requests.chatReads?.abort();
  requests.chatReads = undefined;
  requests.connectionTest?.controller.abort();
  for (const controller of requests.activeReviews.values()) controller.abort();
}

function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
  const frame = event.senderFrame;
  return Boolean(
    window &&
      !window.isDestroyed() &&
      event.sender === window.webContents &&
      frame &&
      frame === event.sender.mainFrame &&
      frame.url.split("#")[0] === page,
  );
}

function installApi() {
  const vault = new Vault(join(app.getPath("userData"), "credentials.bin"));
  const database = new SqliteStore(
    join(app.getPath("userData"), "hodges.sqlite"),
  );
  app.once("will-quit", () => database.close());
  const service = new CopilotService({
    activity: log,
    stateDirectory: join(app.getPath("userData"), "runtime"),
  });
  const { handle, handleRepository } = trustedHandlers(log, trusted);
  const resetRepositoryAccess = registerRepositoryHandlers(
    handleRepository,
    vault,
    service,
    requests,
    database.scope("desktop"),
    database.scope("desktop-preferences"),
  );
  function resetAccess() {
    resetRepositoryAccess();
    abortModelRequests();
  }
  handle(
    channels.windowControl,
    "Cannot change the window",
    async (_, action) => {
      if (!window) throw new Error("Window unavailable");
      switch (action) {
        case "minimize":
          return window.minimize();
        case "toggle-maximize":
          return window.isMaximized() ? window.unmaximize() : window.maximize();
        case "close":
          return window.close();
        case "quit":
          return app.quit();
        default:
          throw new Error("Unknown window action");
      }
    },
  );
  registerAccountHandlers(handle, vault, resetAccess);
  handle(
    channels.test,
    "Connection test did not complete",
    async (event, id) => {
      if (
        requests.connectionTest ||
        requests.activeReviews.size ||
        !isRequestId(id)
      )
        throw new Error("Invalid or busy");
      const controller = new AbortController();
      requests.connectionTest = { id, controller };
      try {
        const credentials = await vault.read();
        if (!credentials) throw new Error("Not signed in");
        controller.signal.throwIfAborted();
        await service.testConnection(
          credentials,
          (text) => {
            if (!controller.signal.aborted && trusted(event)) {
              event.senderFrame?.send(channels.text, id, text);
            }
          },
          controller.signal,
        );
        controller.signal.throwIfAborted();
      } finally {
        requests.connectionTest = undefined;
      }
    },
  );
  ipcMain.on(channels.cancel, (event, id: unknown) => {
    if (!trusted(event)) return;
    if (typeof id !== "string") return;
    log("cancelRequest")("completed");
    requests.activeReviews.get(id)?.abort();
    if (requests.connectionTest?.id === id)
      requests.connectionTest.controller.abort();
    if (requests.preview?.id === id) requests.preview.controller.abort();
  });
}

async function openWindow() {
  const placementPath = join(app.getPath("userData"), "window-state.json");
  const primary = screen.getPrimaryDisplay();
  const placement = loadWindowState(placementPath, [
    primary.workArea,
    ...screen
      .getAllDisplays()
      .filter((display) => display.id !== primary.id)
      .map((display) => display.workArea),
  ]);
  const view = new BrowserWindow({
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    show: false,
    resizable: true,
    movable: true,
    title: displayName,
    icon:
      process.platform === "win32"
        ? join(app.getAppPath(), "icon.ico")
        : join(app.getAppPath(), "web", "android-chrome-512x512.png"),
    frame: false,
    webPreferences: {
      preload: join(app.getAppPath(), "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  });
  window = view;
  view.once("ready-to-show", () => {
    if (placement.maximized) view.maximize();
    if (placement.fullScreen) view.setFullScreen(true);
    view.show();
  });
  view.on("close", () =>
    saveWindowState(placementPath, {
      ...view.getNormalBounds(),
      maximized: view.isMaximized(),
      fullScreen: view.isFullScreen(),
    }),
  );
  if (process.platform !== "darwin") view.removeMenu();
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (
      url === userGuideUrl ||
      url === githubDeviceUrl ||
      url === githubInstallationUrl() ||
      isRepositoryPageUrl(url)
    ) {
      const finish = log(
        url === userGuideUrl ? "openDocumentation" : "openProviderPage",
      );
      void shell.openExternal(url).then(
        () => finish("completed"),
        () => finish("failed"),
      );
    } else log("openProviderPage")("denied");
    return { action: "deny" };
  });
  view.webContents.on("will-navigate", (event) => event.preventDefault());
  view.webContents.on("will-attach-webview", (event) => event.preventDefault());
  view.webContents.on("render-process-gone", abortModelRequests);
  view.webContents.on("did-start-navigation", (_event, _url, sameDocument) => {
    if (!sameDocument) abortModelRequests();
  });
  view.on("closed", () => {
    abortModelRequests();
    window = null;
  });
  await view.loadURL(page);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let finishStartup: FinishActivity | undefined;
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app
    .whenReady()
    .then(async () => {
      log = desktopLog(join(app.getPath("userData"), "logs"));
      finishStartup = log("application");
      session.defaultSession.setPermissionCheckHandler(() => false);
      session.defaultSession.setPermissionRequestHandler(
        (_wc, _permission, cb) => cb(false),
      );
      session.defaultSession.on("will-download", (event) =>
        event.preventDefault(),
      );
      protocol.handle(
        "app",
        await webAssets(join(app.getAppPath(), "web"), appName),
      );
      installApi();
      await openWindow();
      finishStartup("completed");
      app.on("activate", () => {
        if (!window) void openWindow();
      });
    })
    .catch(() => {
      (finishStartup ?? log("application"))("failed");
      console.error("Unable to start the desktop application");
      app.exit(1);
    });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
