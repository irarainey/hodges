import { join } from "node:path";
import { activityLog, type FinishActivity } from "@workspace/core/activity-log";
import {
  appName,
  displayName,
  githubDeviceUrl,
  type RepositoryReply,
  userGuideUrl,
  validateCredentials,
} from "@workspace/core/contracts";
import { CopilotService } from "@workspace/core/copilot";
import {
  authStatus,
  GitHubLogin,
  GitHubLoginError,
  githubInstallationUrl,
} from "@workspace/core/github-login";
import { ReviewError } from "@workspace/core/pull-report";
import {
  isRepositoryPageUrl,
  RepositoryAccessError,
  RepositoryError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import {
  app,
  BrowserWindow,
  clipboard,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  protocol,
  screen,
  session,
  shell,
} from "electron";
import { desktopLog, type InvokeChannel, loggedInvoke } from "./activity";
import { webAssets } from "./assets";
import { channels } from "./channels";
import {
  type DesktopRequests,
  type RegisterRepositoryHandler,
  registerRepositoryHandlers,
} from "./repository-handlers";
import { Vault } from "./vault";
import { loadWindowState, saveWindowState } from "./window-state";
import { windowsAppId } from "./windows-app-id";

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
  let githubLogin: Promise<GitHubLogin> | undefined;
  const vault = new Vault(join(app.getPath("userData"), "credentials.bin"));
  const database = new SqliteStore(
    join(app.getPath("userData"), "hodges.sqlite"),
  );
  app.once("will-quit", () => database.close());
  const service = new CopilotService({
    activity: log,
    stateDirectory: join(app.getPath("userData"), "runtime"),
  });
  type Handler = (event: IpcMainInvokeEvent, arg: unknown) => Promise<unknown>;
  function handle(channel: InvokeChannel, errorMessage: string, fn: Handler) {
    ipcMain.handle(channel, async (event, arg: unknown) => {
      const allowed = trusted(event);
      try {
        return await loggedInvoke(log, channel, allowed, arg, () =>
          fn(event, arg),
        );
      } catch (error) {
        if (!allowed) throw new Error("Access denied");
        if (error instanceof GitHubLoginError) throw new Error(error.message);
        // Never send filesystem paths, SDK errors, or provider responses over IPC.
        throw new Error(errorMessage);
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
                  progress === null || typeof progress === "string"
                    ? channels.chatText
                    : channels.progress,
                  id,
                  progress,
                );
            }),
          };
        } catch (error) {
          if (error instanceof RepositoryAccessError)
            return { error: error.message, reconnect: true };
          if (error instanceof StaleFileDiffError)
            return { error: error.message, staleFileDiff: true };
          if (error instanceof RepositoryError || error instanceof ReviewError)
            return { error: error.message };
          throw error;
        }
      },
    );
  };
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
  handle(
    channels.status,
    "Cannot read the OS-backed credential store",
    async () => authStatus(await vault.read()),
  );
  handle(channels.startGitHub, "Could not start GitHub sign-in", async () => {
    const attempt = GitHubLogin.start();
    githubLogin = attempt;
    const login = await attempt;
    if (attempt !== githubLogin)
      throw new GitHubLoginError("This sign-in code is no longer current.");
    return login.challenge;
  });
  handle(channels.cancelGitHub, "Could not cancel GitHub sign-in", async () => {
    githubLogin = undefined;
  });
  handle(
    channels.copyGitHubUserCode,
    "Could not copy the sign-in code",
    async (_, displayedCode) => {
      if (!githubLogin)
        throw new GitHubLoginError("No GitHub sign-in in progress.");
      clipboard.writeText((await githubLogin).userCodeForCopy(displayedCode));
    },
  );
  handle(channels.checkGitHub, "Could not finish GitHub sign-in", async () => {
    const login = githubLogin;
    if (!login) throw new GitHubLoginError("No GitHub sign-in in progress.");
    const credentials = await (await login).check();
    if (!credentials) return false;
    if (login !== githubLogin)
      throw new GitHubLoginError("GitHub sign-in was canceled.");
    githubLogin = undefined;
    resetAccess();
    await vault.finishGitHubSignIn(credentials);
    return true;
  });
  handle(
    channels.signIn,
    "Cannot save credentials securely",
    async (_event, input) => {
      const credentials = validateCredentials(input);
      githubLogin = undefined;
      resetAccess();
      await vault.write(credentials);
    },
  );
  handle(channels.signOut, "Cannot remove credentials", async () => {
    githubLogin = undefined;
    resetAccess();
    await vault.write(null);
  });
  handle(
    channels.test,
    "Connection test did not complete",
    async (event, id) => {
      if (
        requests.connectionTest ||
        requests.activeReviews.size ||
        typeof id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(id)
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
