# 0003 — Keep credentials and privileged operations on the host

**Decision.** The host performs GitHub device-token exchange. The UI receives a user-facing challenge and sign-in status. A public client ID can ship with the app; it is not a user credential. A provider key entered in the UI goes to the host, not into renderer storage.

**Web server consequence.** SQLite stores a hash of the session cookie, not the cookie itself. The server uses authenticated encryption with a host-only key to store model credentials, GitHub refresh tokens and repository grants. Cached source and reviews are separate: they belong to one session but are not encrypted by Hodges. They expire with the session after one hour and are removed on sign-out.

The [session boundary tests](../../packages/server/test/sessions/boundaries.test.ts) check what reaches the renderer and which provider endpoints are allowed. The [storage tests](../../packages/server/test/sessions/storage.test.ts) cover restart, expiry and revocation; the [credential tests](../../packages/server/test/sessions/credentials.test.ts) cover token rotation.

**Desktop consequence.** [Main](../../packages/desktop/src/app/main.ts) checks who sent an IPC request; [preload](../../packages/desktop/src/ipc/preload.ts) exposes named operations. The [vault](../../packages/desktop/src/account/vault.ts) refuses to persist credentials without OS-backed encryption. Plaintext is explicitly not a fallback.

**Limit.** Durable browser sessions support one server process with a private local volume, not multiple replicas. See [local data and logs](../local-data.md#sessions-and-storage) for volume permissions, key management and backup implications.
