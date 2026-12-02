---
description: "Keep hosted routes, session state and server tests organized by responsibility"
applyTo: "packages/server/src/**/*.ts,packages/server/test/**/*.ts"
---

# Server module boundaries

- Aim for at most 300 lines per file. `bun lint` enforces a 400-line ceiling for server source, including blank lines. Split by behaviour; don't scatter one request's error and cancellation paths across files to meet a line target.
- Put routes under their owning feature: `account`, `models`, `preferences`, `repository` or `review`. Register them in [`app/app.ts`](../../packages/server/src/app/app.ts) after the shared HTTP middleware. Keep provider reads and model policy in core.
- Resolve login cookies through `sessions/cookies.ts` so restored sessions use the current provider allowlist. A signed workspace cookie identifies preferences, not a login. Keep session state, grant revocation and expiry in `sessions`, not in route modules.
- Chat questions and summaries share one review job counter per app. Use `review/jobs.ts`; do not create a counter per route or a module-global counter. Use `observability/activity.ts` for streams so activity ends on completion, failure or cancellation, not on the first HTTP headers.
- Mirror the feature under `test` and exercise routes through `createApp`. Keep fixtures beside the suites that share them, or in `test/fixtures` for cross-feature setups. When moving the entry point, update the package scripts, Docker command and path to the built web UI together.
