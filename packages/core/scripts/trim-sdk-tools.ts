import { readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";

const [output, consumer = "."] = process.argv.slice(2);
if (!output) throw new Error("Expected a production staging directory.");

if (process.arch === "x64" && ["win32", "linux"].includes(process.platform)) {
  const modules = await realpath(resolve(output, "node_modules"));
  const fromConsumer = createRequire(resolve(output, consumer, "package.json"));
  const fromSdk = createRequire(fromConsumer.resolve("@microsoft/copilot-sdk"));
  const name = `@microsoft/copilot-sdk-${process.platform}-x64`;
  const manifest = await realpath(fromSdk.resolve(`${name}/package.json`));
  const root = dirname(manifest);
  if (!root.startsWith(modules + sep))
    throw new Error(
      "Expected the platform SDK inside the staged dependencies.",
    );
  const pkg = JSON.parse(await readFile(manifest, "utf8"));
  if (pkg.name !== name) throw new Error("Unexpected platform SDK manifest.");

  // Only this release's asset layout has been checked against the offline probe.
  if (pkg.version === "2.0.11") {
    const tools = ["tgrep", "ripgrep", "plugins/browser-use"];
    if (process.platform === "win32") tools.push("plugins/computer-use");
    for (const tool of tools) await rm(join(root, tool), { recursive: true });
  }
}
