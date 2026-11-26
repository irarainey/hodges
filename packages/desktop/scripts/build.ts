import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appName } from "@workspace/core/contracts";
import manifest from "../package.json";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(desktop);
const web = resolve("../web/dist");
await readFile(resolve(web, "index.html")).catch(() => {
  throw new Error("Build @workspace/web first; its dist is the desktop UI");
});
const { version, description } = manifest;
await rm("dist/app", { recursive: true, force: true });
await mkdir("dist/app", { recursive: true });
await mkdir("dist/runtime", { recursive: true });
await cp("../core/src/prompts", "dist/runtime/prompts", { recursive: true });
for (const [entry, format, out] of [
  ["src/main.ts", "esm", "dist/runtime/main.mjs"],
  ["src/preload.ts", "cjs", "dist/app/preload.cjs"],
]) {
  execFileSync(
    process.execPath,
    [
      "build",
      entry,
      "--target=node",
      `--format=${format}`,
      `--outfile=${out}`,
      "--external=electron",
      "--external=@github/copilot-sdk",
    ],
    { stdio: "inherit" },
  );
}
await cp(web, "dist/app/web", { recursive: true });
await cp("src/launcher.mjs", "dist/app/launcher.mjs");
await writeFile(
  "dist/app/package.json",
  JSON.stringify({
    name: appName,
    author: appName,
    version,
    description,
    type: "module",
    main: "launcher.mjs",
  }),
);
