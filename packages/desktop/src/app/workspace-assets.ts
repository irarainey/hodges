import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// WebView2 doesn't resolve views:// subresources in a cross-site iframe.
// This listener serves only a snapshot of bundled public files, never an API.
export function serveWorkspace(directory: string, profile: string) {
  const assets = new Map<string, string>();
  function collect(folder: string, prefix: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const url = `${prefix}/${encodeURIComponent(entry.name)}`;
      if (entry.isDirectory()) collect(path, url);
      else if (entry.isFile()) assets.set(url, path);
    }
  }
  collect(directory, "");
  if (!assets.has("/index.html"))
    throw new Error("Missing packaged workspace.");
  // Keep the frame's origin stable so WebView2 restores its theme and zoom.
  const portFile = join(profile, "workspace-port");
  let port = 0;
  try {
    port = Number(readFileSync(portFile, "utf8"));
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error("Invalid saved workspace port.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const listen = (port: number) =>
    Bun.serve({
      hostname: "127.0.0.1",
      port,
      development: false,
      fetch(request, server) {
        const url = new URL(request.url);
        const file = assets.get(url.pathname);
        if (
          request.method !== "GET" ||
          request.headers.get("host") !== `127.0.0.1:${server.port}` ||
          request.headers.has("service-worker") ||
          !file
        )
          return new Response(null, { status: 404 });
        return new Response(Bun.file(file), {
          headers: {
            "Cache-Control": "no-store",
            "Content-Security-Policy": "frame-ancestors views://desktop",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cross-Origin-Resource-Policy":
              url.pathname === "/index.html" ? "cross-origin" : "same-origin",
          },
        });
      },
      error: () => new Response(null, { status: 500 }),
    });
  let server: ReturnType<typeof listen>;
  try {
    server = listen(port);
  } catch (error) {
    if (!port || (error as NodeJS.ErrnoException).code !== "EADDRINUSE")
      throw error;
    server = listen(0);
  }
  if (server.port !== port)
    writeFileSync(portFile, String(server.port), { mode: 0o600 });
  return { origin: server.url.origin, close: () => server.stop(true) };
}
