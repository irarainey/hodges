import { dlopen } from "bun:ffi";
import { isAbsolute, join } from "node:path";
import { windowsAppId } from "./windows-app-id";

// Inno's shortcut starts launcher.exe, but the window belongs to its Bun child.
export function setTaskbarIdentity() {
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (!root || !isAbsolute(root)) throw new Error("Missing Windows directory.");
  const shell = dlopen(join(root, "System32", "shell32.dll"), {
    SetCurrentProcessExplicitAppUserModelID: { args: ["ptr"], returns: "i32" },
  });
  try {
    const id = Buffer.from(`${windowsAppId}\0`, "utf16le");
    return shell.symbols.SetCurrentProcessExplicitAppUserModelID(id) >= 0;
  } finally {
    shell.close();
  }
}
