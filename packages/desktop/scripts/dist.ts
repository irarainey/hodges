import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import rootManifest from "../../../package.json" with { type: "json" };
import { displayName, appName as name } from "../../core/src/config/app.ts";
import manifest from "../package.json" with { type: "json" };
import { windowsAppId } from "../src/window/windows-app-id.ts";
import { writeWinGetManifests } from "./winget.ts";

const { build } = createRequire(import.meta.url)(
  "electron-builder",
) as typeof import("electron-builder");
const desktop = resolve(import.meta.dirname, "..");
const release = resolve(desktop, "..", "..", "dist");
const mode = process.argv[2] ?? "local";
if ((mode !== "local" && mode !== "zip") || process.argv.length > 3)
  throw new Error("Expected release mode: local or zip.");

function findInnoCompiler() {
  if (process.platform !== "win32" || process.arch !== "x64")
    throw new Error("Build the Windows installer on Windows with x64 Node.");
  const candidates = process.env.ISCC_PATH
    ? [process.env.ISCC_PATH]
    : [
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs"),
        process.env["ProgramFiles(x86)"],
        process.env.ProgramFiles,
      ].flatMap((dir) => (dir ? [join(dir, "Inno Setup 6", "ISCC.exe")] : []));
  const compiler = candidates.find((path) => existsSync(path));
  if (!compiler)
    throw new Error(
      "Install Inno Setup 6.6 or later in the 6.x series, or set ISCC_PATH to its ISCC.exe.",
    );
  return compiler;
}

const compiler = mode === "zip" ? undefined : findInnoCompiler();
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
    appId: windowsAppId,
    productName: displayName,
    electronVersion: manifest.devDependencies.electron,
    // The default legacy MakePri crashes when indexing the scaled APPX assets.
    toolsets: { winCodeSign: "1.1.0" },
    directories: {
      output: release,
      buildResources: join(desktop, "resources"),
    },
    files: ["**/*", "!**/node_modules{,/**/*}"],
    npmRebuild: false,
    win: {
      icon: "icon.ico",
      electronLanguages: ["en-US", "en-GB"],
      target: mode === "zip" ? ["zip"] : ["appx", "zip"],
      artifactName: `${displayName}-\${version}-\${arch}.\${ext}`,
      forceCodeSigning: true,
      signtoolOptions: {
        certificateSha1: signing.thumbprint,
        signingHashAlgorithms: ["sha256"],
      },
    },
    appx: {
      backgroundColor: "#f3f3f3",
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

if (compiler) {
  const setupName = `${displayName}-${rootManifest.version}-x64-setup`;
  execFileSync(
    compiler,
    [
      "/Q",
      `/O${release}`,
      `/F${setupName}`,
      `/DAppSource=${join(release, "win-unpacked")}`,
      `/DProduct=${displayName}`,
      `/DProductVersion=${rootManifest.version}`,
      `/DWindowsAppId=${windowsAppId}`,
      join(import.meta.dirname, "installer.iss"),
    ],
    { stdio: "inherit" },
  );
  await writeWinGetManifests(release, `${setupName}.exe`);
}
