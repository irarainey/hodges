import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Count the whole Vue file, including its template and styles, not just its script.
const src = fileURLToPath(new URL("../src/", import.meta.url));
const maxLines = 400;
for (const name of await readdir(src, { recursive: true })) {
  if (!/\.(ts|vue|css)$/.test(name)) continue;
  const text = await readFile(join(src, name), "utf8");
  const lines = text.split("\n").length - Number(text.endsWith("\n"));
  if (lines > maxLines) {
    console.error(`packages/web/src/${name}: ${lines} lines (max ${maxLines})`);
    process.exitCode = 1;
  }
}
