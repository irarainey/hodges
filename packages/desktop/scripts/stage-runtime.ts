import { cp, mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Bun may isolate workspace dependencies behind junctions. Build an independent
// standard Node resolution tree instead of shipping workspace links or all Bun deps.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export async function stageWindowsRuntime(runtime: string) {
  const modules = join(runtime, "node_modules");
  if (process.platform !== "win32" || process.arch !== "x64")
    throw new Error("Build the Windows packages on Windows with x64 Bun.");
  await rm(modules, { recursive: true, force: true });
  await mkdir(modules, { recursive: true });
  const staged = new Map<string, string>();

  async function stage(
    name: string,
    from: string,
    optional = false,
  ): Promise<void> {
    let source: string | undefined;
    for (let dir = from; ; dir = dirname(dir)) {
      const candidate = join(dir, "node_modules", name);
      try {
        await stat(join(candidate, "package.json"));
        source = await realpath(candidate);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (dir === dirname(dir)) break;
    }
    if (!source) {
      if (optional) return;
      throw new Error(`Missing runtime package: ${name}`);
    }
    const manifest: {
      version: string;
      cpu?: string[];
      os?: string[];
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    } = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
    if (
      (manifest.os && !manifest.os.includes(process.platform)) ||
      (manifest.cpu && !manifest.cpu.includes(process.arch))
    )
      return;
    if (staged.has(name)) {
      if (staged.get(name) !== manifest.version)
        throw new Error(`Conflicting runtime versions for ${name}`);
      return;
    }
    staged.set(name, manifest.version);
    const target = join(modules, name);
    await mkdir(dirname(target), { recursive: true });
    await cp(source, target, {
      recursive: true,
      dereference: true,
      filter: (path) =>
        path !== join(source, "node_modules") &&
        !/(\.d\.[cm]?ts|\.map)$/i.test(path) &&
        // Zod's production exports use the compiled JS, not its TS sources and tests.
        !(name === "zod" && path === join(source, "src")),
    });
    for (const child of Object.keys(manifest.dependencies ?? {}))
      await stage(child, source);
    for (const child of Object.keys(manifest.optionalDependencies ?? {}))
      await stage(child, source, true);
  }

  await stage("@microsoft/copilot-sdk", root);
  for (const required of [
    `@microsoft/copilot-sdk-win32-${process.arch}`,
    `@koromix/koffi-win32-${process.arch}`,
  ]) {
    if (!staged.has(required))
      throw new Error(`Missing native SDK package: ${required}`);
  }
  console.log(`Staged ${staged.size} SDK runtime packages (${process.arch})`);
}
