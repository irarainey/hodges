import { execFileSync } from "node:child_process";
import { cp } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { displayName, appName as name } from "../../core/src/constants.ts";
import manifest from "../package.json" with { type: "json" };

const { build } = createRequire(import.meta.url)(
  "electron-builder",
) as typeof import("electron-builder");
const desktop = resolve(import.meta.dirname, "..");
const release = resolve(desktop, "..", "..", "dist");
const artifact = `${displayName}-${manifest.version}-${process.arch}`;
const mode = process.argv[2] ?? "local";
if ((mode !== "local" && mode !== "zip") || process.argv.length > 3)
  throw new Error("Expected release mode: local or zip.");

// Windows PowerShell must discover its own PKI modules, not inherit pwsh's.
delete process.env.PSModulePath;
const signing = JSON.parse(
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "RemoteSigned",
      "-File",
      join(import.meta.dirname, "local-signing.ps1"),
      "-Product",
      displayName,
      "-OutputDirectory",
      release,
    ],
    { encoding: "utf8" },
  ),
) as { thumbprint: string; publisher: string; signTool: string };
process.env.SIGNTOOL_PATH = signing.signTool;
await build({
  projectDir: join(desktop, "dist", "app"),
  config: {
    appId: `app.${name}.desktop`,
    productName: displayName,
    electronVersion: manifest.devDependencies.electron,
    directories: {
      output: release,
      buildResources: join(desktop, "resources"),
    },
    files: ["**/*", "!**/node_modules{,/**/*}"],
    npmRebuild: false,
    win: {
      icon: "web/android-chrome-512x512.png",
      target: mode === "zip" ? ["zip"] : ["appx", "zip"],
      artifactName: `${artifact}.\${ext}`,
      forceCodeSigning: true,
      signtoolOptions: {
        certificateSha1: signing.thumbprint,
        signingHashAlgorithms: ["sha256"],
      },
    },
    appx: {
      applicationId: displayName,
      displayName,
      identityName: `${name}.Local`,
      publisher: signing.publisher,
      publisherDisplayName: displayName,
    },
    // Native SDK libraries and sidecars must stay on real filesystem paths.
    afterPack: ({ appOutDir }) =>
      cp(
        join(desktop, "dist", "runtime"),
        join(appOutDir, "resources", "runtime"),
        { recursive: true },
      ),
  },
  publish: "never",
});
