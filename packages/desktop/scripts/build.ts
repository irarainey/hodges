import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appName } from "@workspace/core/contracts";
import release from "../../../package.json";
import manifest from "../package.json";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(desktop);
const web = resolve("../web/dist");
await readFile(resolve(web, "index.html")).catch(() => {
  throw new Error("Build @workspace/web first; its dist is the desktop UI");
});
await rm("dist/app", { recursive: true, force: true });
// Do not carry old SDKs, prompts or debug artifacts into a new build.
await rm("dist/runtime", { recursive: true, force: true });
await mkdir("dist/app", { recursive: true });
await mkdir("dist/runtime", { recursive: true });
await cp("../core/src/copilot/prompts", "dist/runtime/prompts", {
  recursive: true,
});
for (const [entry, format, out] of [
  ["src/app/main.ts", "esm", "dist/runtime/main.mjs"],
  ["src/ipc/preload.ts", "cjs", "dist/app/preload.cjs"],
]) {
  execFileSync(
    process.execPath,
    [
      "build",
      resolve(entry),
      "--target=node",
      `--format=${format}`,
      `--outfile=${resolve(out)}`,
      ...(!process.argv.includes("--release") &&
      process.env.HODGES_DEBUG_SOURCEMAPS === "1"
        ? ["--sourcemap=inline"]
        : []),
      "--external=electron",
      "--external=@microsoft/copilot-sdk",
    ],
    { cwd: dirname(resolve(out)), stdio: "inherit" },
  );
}
await cp(web, "dist/app/web", { recursive: true });
await cp("resources/icon.ico", "dist/app/icon.ico");
await cp("src/app/launcher.mjs", "dist/app/launcher.mjs");
await writeFile(
  "dist/app/package.json",
  JSON.stringify({
    name: appName,
    author: appName,
    version: release.version,
    description: manifest.description,
    type: "module",
    main: "launcher.mjs",
  }),
);
