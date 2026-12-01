---
description: "TypeScript changes at Hodges package boundaries"
applyTo: "**/*.ts,**/*.vue"
---

For a cross-package payload, start with [the shared contracts](../../packages/core/src/contracts/api.ts). A TypeScript type does not validate incoming JSON or IPC arguments; use the corresponding runtime validator at the receiving boundary.

For module-format changes, distinguish [source compiler settings](../../tsconfig.base.json) from the [desktop build outputs](../../packages/desktop/scripts/build.ts). The generated CommonJS preload is not the source-module convention.
