# 0005 — Package the pinned SDK with its platform runtime

**Decision.** Keep the requested SDK pinned behind the [core adapter](../../packages/core/src/copilot.ts). Use Bun in the hosted process and Electron's Node runtime in desktop main. The [core manifest](../../packages/core/package.json) is authoritative for the version.

**Why.** The [runtime notes](../../DEVELOPERGUIDE.md#copilot-runtime) explicitly retain the requested package rather than silently switching to its successor. They report that the Bun compatibility probe did not require a Node fallback. The [desktop launcher](../../packages/desktop/src/launcher.mjs) requires real filesystem paths for native libraries and the sidecar.

**Packaging consequence.** [Staging](../../packages/desktop/scripts/stage-runtime.ts) resolves dependencies rather than shipping workspace links; [distribution](../../packages/desktop/scripts/dist.ts) places that runtime outside the app archive.

**Unrecorded.** What would justify migrating to another SDK.
