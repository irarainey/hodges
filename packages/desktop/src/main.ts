import { join } from "node:path";
import {
  appName,
  displayName,
  githubDeviceUrl,
  validateCredentials,
} from "@workspace/core/contracts";
import { CopilotService } from "@workspace/core/copilot";
import { GitHubLogin, GitHubLoginError } from "@workspace/core/github-login";
import {
  app,
  BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  protocol,
  session,
  shell,
} from "electron";
import { webAssets } from "./assets";
import { channels } from "./channels";
import { Vault } from "./vault";

app.setName(appName);
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true } },
]);
const page = `app://${appName}/index.html`;
let window: BrowserWindow | null = null;
let active: { id: string; controller: AbortController } | undefined;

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
  let githubLogin: GitHubLogin | undefined;
  const vault = new Vault(join(app.getPath("userData"), "credentials.bin"));
  const service = new CopilotService({
    stateDirectory: join(app.getPath("userData"), "runtime"),
  });
  type Handler = (event: IpcMainInvokeEvent, arg: unknown) => Promise<unknown>;
  function handle(channel: string, errorMessage: string, fn: Handler) {
    ipcMain.handle(channel, async (event, arg: unknown) => {
      if (!trusted(event)) throw new Error("Access denied");
      try {
        return await fn(event, arg);
      } catch (error) {
        if (error instanceof GitHubLoginError) throw new Error(error.message);
        // Never send filesystem paths, SDK errors, or provider responses over IPC.
        throw new Error(errorMessage);
      }
    });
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
        default:
          throw new Error("Unknown window action");
      }
    },
  );
  handle(
    channels.status,
    "Cannot read the OS-backed credential store",
    async () => ({
      mode: (await vault.read())?.mode ?? "signed-out",
    }),
  );
  handle(channels.startGitHub, "Could not start GitHub sign-in", async () => {
    githubLogin = await GitHubLogin.start();
    return githubLogin.challenge;
  });
  handle(channels.checkGitHub, "Could not finish GitHub sign-in", async () => {
    const login = githubLogin;
    if (!login) throw new GitHubLoginError("No GitHub sign-in in progress.");
    const credentials = await login.check();
    if (!credentials) return false;
    if (login !== githubLogin)
      throw new GitHubLoginError("GitHub sign-in was canceled.");
    githubLogin = undefined;
    active?.controller.abort();
    await vault.write(credentials);
    return true;
  });
  handle(
    channels.signIn,
    "Cannot save credentials securely",
    async (_event, input) => {
      const credentials = validateCredentials(input);
      githubLogin = undefined;
      active?.controller.abort();
      await vault.write(credentials);
    },
  );
  handle(channels.signOut, "Cannot remove credentials", async () => {
    githubLogin = undefined;
    active?.controller.abort();
    await vault.write(null);
  });
  handle(
    channels.test,
    "Connection test did not complete",
    async (event, id) => {
      if (active || typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
        throw new Error("Invalid or busy");
      const controller = new AbortController();
      active = { id, controller };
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
        active = undefined;
      }
    },
  );
  ipcMain.on(channels.cancel, (event, id: unknown) => {
    if (trusted(event) && active && active.id === id) active.controller.abort();
  });
}

async function openWindow() {
  const view = new BrowserWindow({
    width: 1080,
    height: 760,
    title: displayName,
    icon: join(app.getAppPath(), "web", "web-app-manifest-512x512.png"),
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
  if (process.platform !== "darwin") view.removeMenu();
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (url === githubDeviceUrl)
      void shell.openExternal(githubDeviceUrl).catch(() => {
        console.error("Could not open the GitHub device verification page");
      });
    return { action: "deny" };
  });
  view.webContents.on("will-navigate", (event) => event.preventDefault());
  view.webContents.on("will-attach-webview", (event) => event.preventDefault());
  view.webContents.on("render-process-gone", () => active?.controller.abort());
  view.webContents.on("did-start-navigation", (_event, _url, sameDocument) => {
    if (!sameDocument) active?.controller.abort();
  });
  view.on("closed", () => {
    active?.controller.abort();
    window = null;
  });
  await view.loadURL(page);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app
    .whenReady()
    .then(async () => {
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
      app.on("activate", () => {
        if (!window) void openWindow();
      });
    })
    .catch(() => {
      console.error("Unable to start the desktop application");
      app.exit(1);
    });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
