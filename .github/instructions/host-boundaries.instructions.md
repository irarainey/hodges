---
description: "Executable references for changes to host and transport boundaries"
applyTo: "packages/core/src/**/*.ts,packages/server/src/**/*.ts,packages/desktop/src/**/*,packages/web/src/api/**/*.ts"
---

Choose the reference for the boundary being changed:

- Hosted auth, session revocation or endpoint policy: [route tests](../../packages/server/src/app.test.ts).
- SSE decoding or termination: [web connection tests](../../packages/web/test/connection.test.ts).
- IPC cancellation, event ownership or listener lifetime: [preload tests](../../packages/desktop/test/preload.test.ts).
- SDK, tool dispatch or platform runtime compatibility: [local smoke probe](../../packages/core/scripts/smoke.ts).
