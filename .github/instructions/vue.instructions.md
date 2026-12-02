---
description: "Changes to the shared browser and desktop UI"
applyTo: "packages/web/src/**/*.vue,packages/web/src/**/*.ts,packages/web/src/**/*.css"
---

For sign-in changes, follow [the sign-in page](../../packages/web/src/account/SignInPage.vue) and [session store](../../packages/web/src/account/session.ts). Only fields for the selected method should participate in submission. Do not turn a pending device approval into signed-in state.

For long-running page actions, check navigation and cancellation against [Account connection](../../packages/web/src/account/LinkedAccounts.vue). For theme changes, [App.vue](../../packages/web/src/app/App.vue) owns restoration and the dark default; check both a fresh launch and a saved choice.
