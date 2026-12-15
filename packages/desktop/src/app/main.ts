import { dlopen } from "bun:ffi";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { displayName } from "@workspace/core/contracts";
import Electrobun, { BrowserWindow, Screen } from "electrobun/main";
import {
  type DesktopDocument,
  desktopPage,
  inDesktopPage,
} from "../ipc/document";
import { acquireProfile, markWindow } from "../window/single-instance";
import { loadWindowState, saveWindowState } from "../window/state";
import { setTaskbarIdentity } from "../window/taskbar";
import { desktopServices } from "./services";
import { serveWorkspace } from "./workspace-assets";

async function start() {
  const root = process.env.LOCALAPPDATA;
  if (
    process.platform !== "win32" ||
    process.arch !== "x64" ||
    !root ||
    !isAbsolute(root)
  )
    throw new Error("Windows x64 with local application data is required.");
  const taskbarReady = !Electrobun.app.isPackaged || setTaskbarIdentity();
  const directory = join(root, "HodgesElectrobun");
  mkdirSync(directory, { recursive: true });
  const lock = await acquireProfile(directory);
  if (!lock) return Electrobun.Utils.quit();
  const assets = serveWorkspace(
    join(import.meta.dir, "../views/ui"),
    directory,
  );
  const placementFile = join(directory, "window-state.json");
  const primary = Screen.getPrimaryDisplay();
  let restoreFailed = false;
  let placement = loadWindowState(
    placementFile,
    [
      primary.workArea,
      ...Screen.getAllDisplays()
        .filter((display) => display.id !== primary.id)
        .map((display) => display.workArea),
    ],
    () => {
      restoreFailed = true;
    },
  );
  // WebView2 paints this opaque ARGB colour before it can read the page CSS.
  process.env.WEBVIEW2_DEFAULT_BACKGROUND_COLOR = "FF121519";
  const window = new BrowserWindow({
    title: displayName,
    frame: placement,
    hidden: true,
    titleBarStyle: "hiddenInset",
    sandbox: true,
    renderer: "native",
    allowedProtocols: { views: true, appData: false },
    navigationRules: JSON.stringify(["^*", desktopPage, `${desktopPage}#*`]),
    url: desktopPage,
  });
  markWindow(directory, window.ptr);
  const capturePlacement = () => {
    if (window.isMinimized()) return;
    const maximized = window.isMaximized();
    const fullScreen = window.isFullScreen();
    placement = {
      ...(maximized || fullScreen ? placement : window.getFrame()),
      maximized,
      fullScreen,
    };
  };
  // The sandboxed preload does not install Electrobun's drag-region helpers.
  // Bind the same two operations to this window only, not a renderer-supplied ID.
  const move = dlopen(join(dirname(process.execPath), "libNativeWrapper.dll"), {
    startWindowMove: { args: ["ptr"], returns: "void" },
    stopWindowMove: { args: [], returns: "void" },
  });
  const view = window.webview;
  const services = desktopServices(directory, {
    copyCode: (code) => Electrobun.Utils.clipboardWriteText(code),
    openExternal: (url) => Electrobun.Utils.openExternal(url),
    async chooseFolder(startingFolder) {
      const [path] = await Electrobun.Utils.openFileDialog({
        startingFolder,
        canChooseFiles: false,
        canChooseDirectory: true,
        allowsMultipleSelection: false,
      });
      return path || null;
    },
    control(action) {
      switch (action) {
        case "workspace-ready":
          return showWindow();
        case "begin-caption-drag": {
          const handle = window.ptr;
          if (!handle) throw new Error("Window unavailable.");
          return move.symbols.startWindowMove(handle);
        }
        case "end-caption-drag":
          return move.symbols.stopWindowMove();
        case "minimize":
          return window.minimize();
        case "toggle-maximize":
          return window.isMaximized() ? window.unmaximize() : window.maximize();
        case "close":
        case "quit":
          return window.close();
        default:
          throw new Error("Unknown window action.");
      }
    },
  });
  let doc: DesktopDocument | undefined;
  if (!taskbarReady) services.log("windowControl")("failed");
  if (restoreFailed) services.log("restoreWindow")("failed");
  services.log("application")("completed");
  let generation = 0;
  let closed = false;
  let shown = false;
  function showWindow() {
    if (shown || closed) return;
    shown = true;
    clearTimeout(showFallback);
    if (placement.maximized) window.maximize();
    if (placement.fullScreen) window.setFullScreen(true);
    window.show();
    window.on("move", capturePlacement);
    window.on("resize", capturePlacement);
  }
  // Keep the window reachable even if WebView2 never signals readiness.
  const showFallback = setTimeout(showWindow, 5000);
  let drained = Promise.resolve();
  function revoke() {
    generation++;
    if (doc) {
      move.symbols.stopWindowMove();
      drained = doc.revoke();
      doc = undefined;
    }
    return drained;
  }
  const channel = `host-message-${view.id}`;
  const receive = (event: { data: { detail: unknown } }) =>
    doc?.receive(event.data.detail);
  Electrobun.events.on(channel, receive);
  view.on("will-navigate", revoke);
  view.on("dom-ready", async () => {
    if (closed) return;
    const cleanup = revoke();
    const owner = generation;
    await cleanup;
    if (generation !== owner) return;
    doc = services.open((grant, message) =>
      view.executeJavascript(
        inDesktopPage(
          `window.hodgesReceive(${JSON.stringify(grant)}, ${JSON.stringify(message)})`,
        ),
      ),
    );
    view.executeJavascript(
      inDesktopPage(
        `window.hodgesConnect(${JSON.stringify(doc.grant)}, ${JSON.stringify(assets.origin)})`,
      ),
    );
  });
  window.on("close", async () => {
    closed = true;
    clearTimeout(showFallback);
    saveWindowState(placementFile, placement, () =>
      services.log("saveWindow")("failed"),
    );
    Electrobun.events.off(channel, receive);
    await revoke();
    await assets.close();
    services.close();
    move.close();
    lock.close();
    Electrobun.Utils.quit();
  });
}
try {
  await start();
} catch {
  await Electrobun.Utils.showMessageBox({
    type: "error",
    title: displayName,
    message:
      "Cannot open Hodges 2. Close any other Hodges 2 window and check that Local App Data is writable.",
  });
  Electrobun.Utils.quit();
}
