import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

// Only filenames discovered in the bundled web tree can become responses.
export async function webAssets(root: string, host: string) {
  const assets = new Map<string, string>();
  async function collect(dir: string, prefix: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const key = `${prefix}/${encodeURIComponent(entry.name)}`;
      if (entry.isDirectory()) await collect(path, key);
      else if (entry.isFile()) assets.set(key, path);
    }
  }
  await collect(root, "");
  const csp =
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; manifest-src 'self'; font-src 'self'; connect-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
  return async (request: Request) => {
    const url = new URL(request.url);
    const path = assets.get(url.pathname);
    if (
      !path ||
      request.method !== "GET" ||
      url.protocol !== "app:" ||
      url.host !== host ||
      url.username ||
      url.password
    )
      return new Response(null, { status: 404 });
    return new Response(new Uint8Array(await readFile(path)), {
      headers: {
        "Content-Type": mime[extname(path)] ?? "application/octet-stream",
        "Content-Security-Policy": csp,
        "X-Content-Type-Options": "nosniff",
      },
    });
  };
}
