// Loaded by the package *test driver* in an isolated Bun configuration, never by the app.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread } from "node:worker_threads";

if (isMainThread) {
  // Bun's launcher preload is not inherited by the Electrobun app worker.
  globalThis.Worker = class extends Worker {
    constructor(url, options) {
      super(url, { ...options, preload: [import.meta.path] });
    }
  };
} else {
  const github = process.env.HODGES_FIXTURE_GITHUB === "1";
  const origin = new URL(process.env.HODGES_FIXTURE_ORIGIN);
  if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1")
    throw new Error("The package fixture must run on loopback.");
  const send = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    if (
      github &&
      init?.method === "POST" &&
      init.redirect === "error" &&
      !auth &&
      url.origin === "https://github.com" &&
      ["/login/device/code", "/login/oauth/access_token"].includes(
        url.pathname,
      ) &&
      init.body instanceof URLSearchParams &&
      init.body.get("client_id") === "hodges-offline-test"
    ) {
      return send(`${origin.origin}${url.pathname}`, init);
    }
    if (
      (init?.method ?? "GET") !== "GET" ||
      init.redirect !== "error" ||
      !/^Bearer hodges-synthetic-[\da-f-]{36}$/.test(auth) ||
      url.origin !== "https://api.github.com" ||
      !(
        url.pathname === "/user" ||
        url.pathname === "/repos/example/trial" ||
        url.pathname.startsWith("/repos/example/trial/")
      ) ||
      createHash("sha256").update(auth).digest("hex") !==
        process.env.HODGES_FIXTURE_AUTH_HASH
    )
      throw new Error("Unexpected fixture request.");
    return send(`${origin.origin}${url.pathname}${url.search}`, init);
  };
  writeFileSync(join(process.env.LOCALAPPDATA, "fixture-ready"), "");
}
