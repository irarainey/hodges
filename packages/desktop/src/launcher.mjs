import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app } from "electron";

// The SDK loads native libraries and a platform sidecar from the real filesystem.
const root = app.isPackaged
  ? process.resourcesPath
  : join(import.meta.dirname, "..");
await import(pathToFileURL(join(root, "runtime", "main.mjs")).href).catch(
  () => {
    console.error("Unable to load the desktop runtime");
    app.exit(1);
  },
);
