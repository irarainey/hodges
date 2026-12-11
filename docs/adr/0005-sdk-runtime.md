# 0005 — Package the pinned SDK with its platform runtime

**Decision.** Keep the requested SDK pinned behind the [core adapter](../../packages/core/src/copilot/service.ts). Use Bun in the hosted process and Electron's Node runtime in desktop main. The [core manifest](../../packages/core/package.json) is authoritative for the version.

**Why.** The original compatibility probe did not require a Node fallback on the server. The [smoke check](../../DEVELOPERGUIDE.md#copilot-runtime) exercises the installed SDK and CLI on Bun. The [desktop launcher](../../packages/desktop/src/app/launcher.mjs) requires real filesystem paths for native libraries and the sidecar.

**Packaging consequence.** [Staging](../../packages/desktop/scripts/stage-runtime.ts) resolves dependencies rather than shipping workspace links; [distribution](../../packages/desktop/scripts/dist.ts) places that runtime outside the app archive.

The [production trim](../../packages/core/scripts/trim-sdk-tools.ts) omits bundled search tools and browser/computer automation plugins from the pinned Windows and Linux x64 packages. Hodges supplies its own review evidence and disables built-in and MCP tools. Keep the native runtime, authentication libraries and notices. Other architectures and SDK versions keep the default tool payload until their packaged runtimes are verified.

**V2 migration.** Move to the maintained `@microsoft/copilot-sdk` and its matching protocol-4 runtime. Explicitly spawn it over stdio rather than adopting the new in-process default: each job needs an isolated environment, and terminating a timed-out model must not stop the host or another review. For bring-your-own-key sessions, disable the Copilot model catalog and route only to the named provider; pass the selected deployment ID unchanged on the wire.
