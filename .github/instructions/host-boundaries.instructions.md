---
description: "Executable references for changes to host and transport boundaries"
applyTo: "packages/core/src/**/*.ts,packages/server/src/**/*.ts,packages/desktop/src/**/*,packages/web/src/api/**/*.ts"
---

Choose the reference for the boundary being changed:

- Hosted auth, session revocation or endpoint policy: [session boundary tests](../../packages/server/test/sessions/boundaries.test.ts) and [restored credential tests](../../packages/server/test/sessions/credentials.test.ts).
- SSE decoding or termination: [web connection tests](../../packages/web/test/api/connection.test.ts).
- IPC cancellation, event ownership or listener lifetime: [desktop bridge stream tests](../../packages/desktop/test/ipc/bridge-streams.test.ts).
- SDK, tool dispatch or platform runtime compatibility: [local smoke probe](../../packages/core/scripts/smoke.ts).
