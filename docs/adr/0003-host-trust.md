# 0003 — Keep credentials and privileged operations on the host

**Decision.** The host performs GitHub device-token exchange. The UI receives a user-facing challenge and sign-in status. A public client ID can ship with the app; it is not a user credential. A provider key entered in the UI goes to the host, not into renderer storage.

**Hosted consequence.** An opaque cookie identifies an expiring in-memory session. The [route tests](../../packages/server/src/app.test.ts) check that the device secret and access token are not returned, unauthenticated requests cannot run a probe, sign-out revokes access, and cross-origin mutations and unapproved provider endpoints are rejected.

**Desktop consequence.** [Main](../../packages/desktop/src/main.ts) checks who sent an IPC request; [preload](../../packages/desktop/src/preload.ts) exposes named operations. The [vault](../../packages/desktop/src/vault.ts) refuses to persist credentials without OS-backed encryption. Plaintext is explicitly not a fallback.

**Deferred.** Durable sessions or sessions shared across replicas would require encrypted storage with expiry. No backend has been selected. See [hosted deployment](../hosted-deployment.md#sessions-and-provider-endpoints) for the current session lifetime.
