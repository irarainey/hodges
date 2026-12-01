# 0004 — Isolate the connection probe from the host account

**Decision.** Give each connection test a temporary home and working directory, explicit credentials, and the fixed mock-diff tool. Disable discovery and deny broader tool permissions.

**Why.** The [runtime environment builder](../../packages/core/src/copilot/runtime.ts) explicitly replaces rather than extends the inherited environment so credentials, CLI settings and plugin paths are not inherited. The operation tests the credentials supplied to Hodges, not an existing CLI login or checkout.

**Evidence.** The [smoke probe](../../packages/core/scripts/smoke.ts) substitutes the provider, not the SDK or CLI. It checks the available tool, delivery of the mock result, incremental output and removal of temporary state.
