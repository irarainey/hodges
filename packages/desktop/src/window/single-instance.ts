import { dlopen, type Pointer } from "bun:ffi";
import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { displayName } from "@workspace/core/contracts";
import { windowsAppId } from "./windows-app-id";

const sqliteBusy = 5;
const swRestore = 9;

function windowApi() {
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (!root || !isAbsolute(root)) throw new Error("Missing Windows directory.");
  return dlopen(join(root, "System32", "user32.dll"), {
    FindWindowExW: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "ptr" },
    SetPropW: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    GetPropW: { args: ["ptr", "ptr"], returns: "ptr" },
    IsIconic: { args: ["ptr"], returns: "i32" },
    ShowWindowAsync: { args: ["ptr", "i32"], returns: "i32" },
    SetForegroundWindow: { args: ["ptr"], returns: "i32" },
  });
}

// A caption alone cannot distinguish another application or an isolated test profile.
function windowMarker(directory: string) {
  const profile = createHash("sha256")
    .update(directory.toLowerCase())
    .digest("hex");
  return Buffer.from(`${windowsAppId}.${profile}\0`, "utf16le");
}

export function markWindow(directory: string, handle: Pointer | null) {
  const api = windowApi();
  try {
    if (
      !handle ||
      !api.symbols.SetPropW(handle, windowMarker(directory), handle)
    )
      throw new Error("Cannot register the Hodges window.");
  } finally {
    api.close();
  }
}

function activateWindow(directory: string) {
  const api = windowApi();
  try {
    const win = api.symbols;
    const title = Buffer.from(`${displayName}\0`, "utf16le");
    const marker = windowMarker(directory);
    for (
      let handle = win.FindWindowExW(null, null, null, title);
      handle;
      handle = win.FindWindowExW(null, handle, null, title)
    ) {
      if (win.GetPropW(handle, marker) !== handle) continue;
      if (win.IsIconic(handle) && !win.ShowWindowAsync(handle, swRestore))
        return false;
      // Windows may flash the taskbar button instead if the user has switched away.
      win.SetForegroundWindow(handle);
      return true;
    }
    return false;
  } finally {
    api.close();
  }
}

export async function acquireProfile(directory: string) {
  const lock = new DatabaseSync(join(directory, "instance.sqlite"));
  try {
    // The owner may still be creating its window or draining work on close.
    const deadline = performance.now() + 5000;
    for (;;) {
      try {
        lock.exec("BEGIN EXCLUSIVE");
        return lock;
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !("errcode" in error) ||
          error.errcode !== sqliteBusy
        )
          throw error;
        if (activateWindow(directory)) {
          lock.close();
          return;
        }
        if (performance.now() >= deadline) throw error;
        await delay(100);
      }
    }
  } catch (error) {
    lock.close();
    throw error;
  }
}
