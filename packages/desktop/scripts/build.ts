import { execFileSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { stageWindowsRuntime } from "./stage-runtime";

const channel = process.argv[2];
if (channel !== "dev" && channel !== "stable")
  throw new Error("Choose a dev or stable desktop build.");
if (process.platform !== "win32" || process.arch !== "x64") {
  if (process.argv.includes("--if-supported")) {
    console.log("Skipping Windows x64 desktop build on this platform.");
    process.exit(0);
  }
  throw new Error("Build Hodges Desktop on Windows with x64 Bun.");
}

const desktop = resolve(import.meta.dirname, "..");
function bun(args: string[]) {
  execFileSync(process.execPath, args, { cwd: desktop, stdio: "inherit" });
}

const runtime = resolve(desktop, "dist/runtime");
await rm(runtime, { recursive: true, force: true });
await mkdir(runtime, { recursive: true });
await stageWindowsRuntime(runtime);
bun(["../core/scripts/trim-sdk-tools.ts", runtime]);
await cp(
  resolve(desktop, "../core/src/copilot/prompts"),
  resolve(runtime, "prompts"),
  {
    recursive: true,
  },
);
bun([
  "run",
  "--cwd",
  "../web",
  "vite",
  "build",
  "--config",
  "../desktop/scripts/view.vite.ts",
]);
bun([
  "build",
  "src/view/broker.ts",
  "--target=browser",
  "--outfile=dist/broker.js",
]);
// Hutch's Windows release wrapper calls Windows PowerShell, not pwsh.
delete process.env.PSModulePath;
bun(["run", "electrobun", "build", `--env=${channel}`]);
