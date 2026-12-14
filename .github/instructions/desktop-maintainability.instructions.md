---
description: "Keep desktop host modules and tests organized by responsibility"
applyTo: "packages/desktop/src/**/*,packages/desktop/test/**/*"
---

# Desktop module boundaries

- Aim for at most 300 lines per file. `bun lint` enforces a 400-line ceiling for desktop source, including blank lines. Split by behaviour, not by line number.
- Put Electrobun startup and packaged assets in `src/app`, window placement and identity in `src/window`, and credentials in `src/account`. Keep the host, broker and workspace output paths in the [build script](../../packages/desktop/scripts/build.ts) stable when moving their source.
- Keep the renderer bridge, named channels and trusted main-process dispatch in `src/ipc`. Register account, repository and review operations with that dispatcher rather than exposing another IPC entry point. Activity names and privacy-safe logging belong in `src/observability`.
- Keep repository grants, cancellation and cache invalidation together in [`repository/session.ts`](../../packages/desktop/src/repository/session.ts). Review and chat handlers use that same session; do not create a second cache or set of request controllers when splitting a handler.
- Mirror the owning feature under `test`. Keep IPC mock setup beside the suites that use it, and exercise success, failure and cancellation through the same bridge as the renderer.
