import { join } from "node:path";
import {
  appName,
  displayName,
  githubDeviceUrl,
  type RepositoryReply,
  reviewConcurrency,
  validateCredentials,
} from "@workspace/core/contracts";
import { CopilotService } from "@workspace/core/copilot";
import {
  readFileChange,
  summariseSelection,
} from "@workspace/core/file-change";
import {
  authStatus,
  GitHubLogin,
  GitHubLoginError,
  githubInstallationUrl,
} from "@workspace/core/github-login";
import {
  PreparedPulls,
  RepositoryLifetimes,
  readOpenPull,
} from "@workspace/core/pull-details";
import { ReviewFormatError } from "@workspace/core/pull-report";
import {
  isPullRequestUrl,
  parseRepository,
  RepositoryAccessError,
  RepositoryError,
  readPullPage,
  validateGrant,
  validatePage,
  validatePullNumber,
  validateReviewLength,
  validateReviewModel,
} from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import {
  SessionReviewSlots,
  validatedConcurrency,
} from "@workspace/core/review-scheduler";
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
import { webAssets } from "./assets";
import { channels } from "./channels";
import { Vault } from "./vault";
import { loadWindowState, saveWindowState } from "./window-state";

app.setName(appName);
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true } },
]);
const page = `app://${appName}/index.html`;
let window: BrowserWindow | null = null;
type RequestHandle = { id: string; controller: AbortController };
let connectionTest: RequestHandle | undefined;
const activeReviews = new Map<string, AbortController>();

function abortModelRequests() {
  connectionTest?.controller.abort();
  for (const controller of activeReviews.values()) controller.abort();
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
  let githubLogin: GitHubLogin | undefined;
  let sourceLifetime = new AbortController();
  let preview: RequestHandle | undefined;
  let listingModels = false;
  const reviews = new ReviewCache();
  const slots = new SessionReviewSlots();
  const prepared = new PreparedPulls();
  const sources = new RepositoryLifetimes();
  function resetAccess() {
    reviews.clear();
    prepared.clear();
    sources.clear();
    sourceLifetime.abort();
    sourceLifetime = new AbortController();
    abortModelRequests();
  }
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
  // Return expected access denials as UI feedback, not IPC failures.
  function handleRepository<T>(
    channel: string,
    errorMessage: string,
    fn: (input: unknown, event: IpcMainInvokeEvent) => Promise<T>,
  ) {
    handle(
      channel,
      errorMessage,
      async (event, input): Promise<RepositoryReply<T>> => {
        try {
          return { value: await fn(input, event) };
        } catch (error) {
          if (error instanceof RepositoryAccessError)
            return { error: error.message, reconnect: true };
          if (
            error instanceof RepositoryError ||
            error instanceof ReviewFormatError
          )
            return { error: error.message };
          throw error;
        }
      },
    );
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
  handleRepository(
    channels.reviewConcurrency,
    "Could not update review concurrency.",
    async (value) => slots.setLimit(validatedConcurrency(value)),
  );
  handleRepository(
    channels.listReviewModels,
    "Could not load review models. Check your connection and try again.",
    async () => {
      if (listingModels)
        throw new RepositoryError(
          "Already loading review models. Try again shortly.",
        );
      listingModels = true;
      try {
        const signal = AbortSignal.any([
          sourceLifetime.signal,
          AbortSignal.timeout(30_000),
        ]);
        const credentials = await vault.read();
        if (!credentials)
          throw new RepositoryError("Sign in to list review models.");
        const models = await service.listReviewModels(credentials, signal);
        signal.throwIfAborted();
        return models;
      } finally {
        listingModels = false;
      }
    },
  );
  handleRepository(
    channels.connectRepository,
    "Unable to save repository access",
    async (input) => {
      const signal = sourceLifetime.signal;
      const grant = validateGrant(input);
      const credentials = await vault.read();
      if (!credentials) throw new RepositoryError("Sign in first.");
      await readPullPage(grant, credentials, 1, signal);
      signal.throwIfAborted();
      await vault.saveRepository(grant);
      sources.revoke(grant.url);
      reviews.forget(grant.url);
      prepared.clear();
      return grant.url;
    },
  );
  handleRepository(
    channels.removeRepository,
    "Unable to remove saved repository access",
    async (input) => {
      const { url } = parseRepository(input);
      await vault.removeRepository(url);
      sources.revoke(url);
      reviews.forget(url);
      prepared.clear();
    },
  );
  async function savedRepository(input: unknown) {
    if (!input || typeof input !== "object" || !("url" in input))
      throw new RepositoryError("Invalid repository request.");
    const { url } = parseRepository(input.url);
    const signal = sources.signal(url, sourceLifetime.signal);
    const profile = await vault.profile();
    const grant = profile?.repositories.find((item) => item.url === url);
    signal.throwIfAborted();
    if (!profile || !grant) {
      sources.revoke(url);
      throw new RepositoryAccessError("Reconnect this repository in Setup.");
    }
    return { grant, credentials: profile.credentials, signal };
  }
  handleRepository(
    channels.listPullRequests,
    "Unable to load pull requests",
    async (input) => {
      if (!input || typeof input !== "object" || !("page" in input))
        throw new RepositoryError("Invalid repository request.");
      const page = validatePage(input.page);
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const model = validateReviewModel(
        "model" in input ? input.model : undefined,
      );
      const { grant, credentials, signal } = await savedRepository(input);
      const result = await readPullPage(
        grant,
        credentials,
        page,
        signal,
        (number, stamp) =>
          reviews.rating(grant.url, number, stamp, model, length),
      );
      signal.throwIfAborted();
      return result;
    },
  );
  handleRepository(
    channels.getOpenPull,
    "Unable to refresh pull request",
    async (input) => {
      if (!input || typeof input !== "object" || !("number" in input))
        throw new RepositoryError("Invalid pull request number.");
      const number = validatePullNumber(input.number);
      const model = validateReviewModel(
        "model" in input ? input.model : undefined,
      );
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const { grant, credentials, signal } = await savedRepository(input);
      const result = await readOpenPull(
        grant,
        credentials,
        number,
        signal,
        (number, stamp) =>
          reviews.rating(grant.url, number, stamp, model, length),
      );
      signal.throwIfAborted();
      return result;
    },
  );
  handleRepository(
    channels.getPullDetails,
    "Unable to load pull request details",
    async (input) => {
      if (!input || typeof input !== "object" || !("number" in input))
        throw new RepositoryError("Invalid pull request number.");
      const number = validatePullNumber(input.number);
      const length = validateReviewLength(
        "length" in input ? input.length : undefined,
      );
      const model = validateReviewModel(
        "model" in input ? input.model : undefined,
      );
      const { grant, credentials, signal } = await savedRepository(input);
      const { details, snapshot } = await prepared.open(
        grant,
        credentials,
        number,
        signal,
      );
      signal.throwIfAborted();
      return {
        ...reviews.restore(grant.url, number, details, model, length),
        snapshot,
      };
    },
  );
  handleRepository(
    channels.getFileChange,
    "Could not load this file diff.",
    async (input) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("path" in input) ||
        !("number" in input) ||
        !("id" in input) ||
        typeof input.id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(input.id)
      )
        throw new RepositoryError("Invalid file diff request.");
      const number = validatePullNumber(input.number);
      preview?.controller.abort();
      const controller = new AbortController();
      preview = { id: input.id, controller };
      try {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const signal = AbortSignal.any([lifetime, controller.signal]);
        const result = await readFileChange(
          grant,
          credentials,
          number,
          input.path,
          signal,
        );
        signal.throwIfAborted();
        return result;
      } finally {
        if (preview?.controller === controller) preview = undefined;
      }
    },
  );
  handleRepository(
    channels.summarisePull,
    "Could not generate the review. Retry or check your account connection.",
    async (input, event) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("number" in input) ||
        !("id" in input) ||
        typeof input.id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(input.id)
      )
        throw new RepositoryError("Invalid review request.");
      if (
        connectionTest ||
        activeReviews.size >= reviewConcurrency ||
        activeReviews.has(input.id)
      )
        throw new RepositoryError(
          "The review cannot start while the model is busy. Try again shortly.",
        );
      const number = validatePullNumber(input.number);
      const controller = new AbortController();
      activeReviews.set(input.id, controller);
      try {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await savedRepository(input);
        const signal = AbortSignal.any([
          lifetime,
          controller.signal,
          AbortSignal.timeout("file" in input ? 90_000 : 30 * 60_000),
        ]);
        const report = await summariseSelection(
          service,
          grant,
          credentials,
          number,
          signal,
          "file" in input ? input.file : undefined,
          reviews,
          validateReviewModel("model" in input ? input.model : undefined),
          validateReviewLength("length" in input ? input.length : undefined),
          {
            concurrency:
              "concurrency" in input && input.concurrency !== undefined
                ? validatedConcurrency(input.concurrency)
                : undefined,
            slots,
            prepared,
            snapshot:
              "snapshot" in input && typeof input.snapshot === "string"
                ? input.snapshot
                : undefined,
            progress:
              "stream" in input && input.stream === true
                ? (progress) => {
                    if (!signal.aborted && trusted(event))
                      event.senderFrame?.send(
                        channels.progress,
                        input.id,
                        progress,
                      );
                  }
                : undefined,
          },
        );
        signal.throwIfAborted();
        return report;
      } finally {
        activeReviews.delete(input.id);
      }
    },
  );
  handle(channels.startGitHub, "Could not start GitHub sign-in", async () => {
    githubLogin = await GitHubLogin.start();
    return githubLogin.challenge;
  });
  handle(
    channels.copyGitHubUserCode,
    "Could not copy the sign-in code",
    async (_, displayedCode) => {
      if (!githubLogin)
        throw new GitHubLoginError("No GitHub sign-in in progress.");
      clipboard.writeText(githubLogin.userCodeForCopy(displayedCode));
    },
  );
  handle(channels.checkGitHub, "Could not finish GitHub sign-in", async () => {
    const login = githubLogin;
    if (!login) throw new GitHubLoginError("No GitHub sign-in in progress.");
    const credentials = await login.check();
    if (!credentials) return false;
    if (login !== githubLogin)
      throw new GitHubLoginError("GitHub sign-in was canceled.");
    githubLogin = undefined;
    resetAccess();
    await vault.write(credentials);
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
        connectionTest ||
        activeReviews.size ||
        typeof id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(id)
      )
        throw new Error("Invalid or busy");
      const controller = new AbortController();
      connectionTest = { id, controller };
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
        connectionTest = undefined;
      }
    },
  );
  ipcMain.on(channels.cancel, (event, id: unknown) => {
    if (!trusted(event)) return;
    if (typeof id !== "string") return;
    activeReviews.get(id)?.abort();
    if (connectionTest?.id === id) connectionTest.controller.abort();
    if (preview && preview.id === id) preview.controller.abort();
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
    icon: join(app.getAppPath(), "web", "android-chrome-512x512.png"),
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
      url === githubDeviceUrl ||
      url === githubInstallationUrl() ||
      isPullRequestUrl(url)
    )
      void shell.openExternal(url).catch(() => {
        console.error("Could not open the provider page");
      });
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
