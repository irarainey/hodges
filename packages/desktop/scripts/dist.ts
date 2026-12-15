import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";
import { NtExecutable, NtExecutableResource, Resource } from "resedit";
import config from "../electrobun.config";

const mode = process.argv[2];
if (mode !== "installer" && mode !== "check")
  throw new Error("Choose installer or check.");
if (process.platform !== "win32" || process.arch !== "x64")
  throw new Error("Package Hodges Desktop on Windows with x64 Bun.");

const { name, version, identifier } = config.app;
const desktop = resolve(import.meta.dirname, "..");
const release = resolve(desktop, "../../dist");
const work = join(desktop, "dist", "windows");
const bundle = join(work, "unpacked");
const artifact = `${name}-${version}-x64`;
const signingScript = join(import.meta.dirname, "windows-signing.ps1");
const powershellArgs = [
  "-NoProfile",
  "-NonInteractive",
  "-ExecutionPolicy",
  "RemoteSigned",
  "-File",
];

function innoSigningCommand() {
  // Inno expands $q to a quote and $f to the quoted file being signed.
  const script = signingScript.replaceAll("$", "$$$$");
  return `/SHodgesRelease=powershell.exe ${powershellArgs.join(" ")} $q${script}$q -Certum $f`;
}

function findInnoCompiler() {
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
      "Install Inno Setup 6.6 or later in the 6.x series, or set ISCC_PATH.",
    );
  return compiler;
}

async function publish(file: string) {
  const destination = join(release, file);
  await rename(join(work, file), destination);
  console.log(`Created ${destination}`);
}

function buildPortableLauncher(output: string) {
  const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (!root) throw new Error("Missing Windows directory.");
  const compiler = join(
    root,
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  if (!existsSync(compiler))
    throw new Error(
      "The portable launcher requires the .NET Framework C# compiler.",
    );
  execFileSync(
    compiler,
    [
      "/nologo",
      "/target:winexe",
      "/platform:x64",
      "/reference:System.Windows.Forms.dll",
      `/win32icon:${join(desktop, "resources", "icon.ico")}`,
      `/out:${output}`,
      join(import.meta.dirname, "portable-launcher.cs"),
    ],
    { stdio: "inherit" },
  );
}

// Windows can fall back to the window owner's file description instead of the shortcut.
async function prepareExecutable(
  file: string,
  kind: "launcher" | "runtime" | "portable-runtime",
) {
  const exe = NtExecutable.from(await readFile(file), { ignoreCert: true });
  const resources = NtExecutableResource.from(exe);
  if (kind === "portable-runtime") {
    // Electrobun embeds the launcher artwork in both RT_ICON and RT_GROUP_ICON.
    resources.entries = resources.entries.filter(
      ({ type }) => type !== 3 && type !== 14,
    );
  }
  const [existing] = Resource.VersionInfo.fromEntries(resources.entries);
  const info = existing ?? Resource.VersionInfo.createEmpty();
  if (!existing) info.lang = 1033;
  if (kind === "launcher") info.setFileVersion(version);
  info.setProductVersion(version);
  for (const language of info.getAllLanguagesForStringValues())
    info.setStringValues(language, {
      FileDescription: name,
      ProductName: name,
    });
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  await writeFile(file, new Uint8Array(exe.generate()));
}

if (mode === "installer") {
  // Pin every signing step, including Inno's subprocesses, to the same certificate.
  const pin = resolve(desktop, "../../.local/signing-thumbprint.txt");
  if (!existsSync(pin))
    throw new Error(
      `Save the Certum code-signing certificate thumbprint in ${pin}.`,
    );
  const thumbprint = (await readFile(pin, "utf8")).trim();
  if (!/^[a-f0-9]{40}$/i.test(thumbprint))
    throw new Error(`Expected a 40-digit hexadecimal thumbprint in ${pin}.`);
  process.env.HODGES_SIGNING_THUMBPRINT = thumbprint;
}

await mkdir(release, { recursive: true });
console.log(`Windows release output: ${release}`);
await rm(work, { recursive: true, force: true });
await mkdir(bundle, { recursive: true });
try {
  // The stable build directory contains a first-run installer wrapper. Only
  // the release archive holds the runnable application suitable for ZIP/Inno.
  const tar = join(work, "stable.tar");
  await pipeline(
    createReadStream(
      join(desktop, "artifacts", `stable-win-x64-${name}.tar.zst`),
    ),
    createZstdDecompress(),
    createWriteStream(tar),
  );
  execFileSync("tar.exe", [
    "-xf",
    tar,
    "--strip-components",
    "1",
    "-C",
    bundle,
  ]);
  await rm(tar);
  const resources = join(bundle, "Resources");
  const info = JSON.parse(
    await readFile(join(resources, "version.json"), "utf8"),
  );
  const build = JSON.parse(
    await readFile(join(resources, "build.json"), "utf8"),
  );
  if (
    info.version !== version ||
    info.identifier !== identifier ||
    info.channel !== "stable" ||
    build.buildEnvironment !== "stable" ||
    build.updateAuthority !== "none"
  )
    throw new Error("Unexpected Windows release identity or channel.");
  for (const required of [
    "main.js",
    "app/bun/index.js",
    "app/bun/node_modules/@microsoft/copilot-sdk-win32-x64/package.json",
    "app/bun/prompts/review.md",
    "app/views/desktop/index.html",
    "app/views/desktop/broker.js",
    "app/views/ui/index.html",
    "app/views/ui/desktop.js",
    "app/views/ui/desktop.css",
  ])
    await access(join(resources, required));

  const bin = join(bundle, "bin");
  const launcher = join(bin, "launcher.exe");
  const portableName = `${name.toLowerCase()}.exe`;
  const portableLauncher = join(work, portableName);
  const runtime = join(bin, "bun.exe");
  const installerRuntime = join(work, "bun.exe");
  buildPortableLauncher(portableLauncher);
  await prepareExecutable(portableLauncher, "launcher");
  await copyFile(runtime, installerRuntime);
  await prepareExecutable(installerRuntime, "runtime");
  await prepareExecutable(launcher, "launcher");
  await prepareExecutable(runtime, "portable-runtime");

  delete process.env.PSModulePath;
  execFileSync(
    "powershell.exe",
    [
      ...powershellArgs,
      signingScript,
      ...(mode === "installer" ? ["-Certum"] : ["-Product", name]),
      portableLauncher,
      runtime,
      installerRuntime,
      launcher,
    ],
    { stdio: "inherit" },
  );

  const zip = `${artifact}.zip`;
  console.log(`Building ${zip}...`);
  execFileSync("tar.exe", [
    "-a",
    "-cf",
    join(work, zip),
    "--exclude",
    "bin/launcher.exe",
    "-C",
    work,
    portableName,
    "-C",
    bundle,
    "bin",
    "Resources",
  ]);

  // The installed runtime keeps its original taskbar artwork.
  await rename(installerRuntime, runtime);
  const compiler = findInnoCompiler();
  const bootstrapper = join(work, "MicrosoftEdgeWebview2Setup.exe");
  console.log("Downloading and verifying Microsoft's WebView2 bootstrapper...");
  execFileSync(
    "powershell.exe",
    [
      ...powershellArgs,
      join(import.meta.dirname, "webview2-bootstrapper.ps1"),
      "-Destination",
      bootstrapper,
    ],
    { stdio: "inherit" },
  );
  const setup = `${artifact}-setup`;
  console.log(
    mode === "check"
      ? "Checking installer without output..."
      : `Building ${setup}.exe...`,
  );
  execFileSync(
    compiler,
    [
      "/Q",
      mode === "check" ? "/O-" : `/O${work}`,
      `/F${setup}`,
      `/DAppSource=${bundle}`,
      `/DWebView2Setup=${bootstrapper}`,
      `/DProduct=${name}`,
      `/DProductVersion=${version}`,
      `/DWindowsAppId=${identifier}`,
      innoSigningCommand(),
      join(import.meta.dirname, "installer.iss"),
    ],
    { stdio: "inherit" },
  );
  if (mode === "installer") {
    execFileSync(
      "powershell.exe",
      [
        ...powershellArgs,
        signingScript,
        "-Certum",
        "-VerifyOnly",
        join(work, `${setup}.exe`),
      ],
      { stdio: "inherit" },
    );
    await publish(zip);
    await publish(`${setup}.exe`);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
