import { execFileSync } from "node:child_process";
import { cp } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type { Configuration } from "electron-builder";
import { displayName, appName as name } from "../../core/src/constants.ts";
import manifest from "../package.json" with { type: "json" };

const { build } = createRequire(import.meta.url)(
  "electron-builder",
) as typeof import("electron-builder");
const desktop = resolve(import.meta.dirname, "..");
const release = join(desktop, "release");
const artifact = `${displayName}-${manifest.version}-${process.arch}`;
const mode = process.argv[2] ?? "local";
if (!["local", "zip", "store", "all"].includes(mode) || process.argv.length > 3)
  throw new Error("Expected release mode: local, zip, store or all.");

function pack(win: Configuration["win"], appx: Configuration["appx"]) {
  return build({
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
      win: { icon: "web/web-app-manifest-512x512.png", ...win },
      appx: { applicationId: displayName, displayName, ...appx },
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
}

function required(key: string) {
  const value = process.env[key]?.trim();
  if (!value)
    throw new Error(
      `Set ${key} to the value from Partner Center's Product identity page.`,
    );
  return value;
}

const store =
  mode === "store" || mode === "all"
    ? {
        identityName: required("APPX_IDENTITY_NAME"),
        publisher: required("APPX_PUBLISHER"),
        publisherDisplayName: required("APPX_PUBLISHER_DISPLAY_NAME"),
      }
    : undefined;

if (mode !== "store") {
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
  await pack(
    {
      target: mode === "zip" ? ["zip"] : ["appx", "zip"],
      artifactName: `${artifact}.\${ext}`,
      forceCodeSigning: true,
      signtoolOptions: {
        certificateSha1: signing.thumbprint,
        signingHashAlgorithms: ["sha256"],
      },
    },
    {
      identityName: `${name}.Local`,
      publisher: signing.publisher,
      publisherDisplayName: displayName,
    },
  );
}

if (store) {
  await pack(
    {
      target: ["appx"],
      artifactName: `${artifact}-store.appx`,
      // Do not resolve ambient CSC_LINK credentials or sign a Partner Center upload.
      cscLink: "",
      signtoolOptions: null,
      signExecutable: false,
    },
    store,
  );
}
