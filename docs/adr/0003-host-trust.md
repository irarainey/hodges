# 0003 — Keep credentials and privileged operations on the host

**Decision.** The host performs GitHub device-token exchange. The UI receives a user-facing challenge and sign-in status. A public client ID can ship with the app; it is not a user credential. A provider key entered in the UI goes to the host, not into renderer storage.

**Web server consequence.** SQLite stores a hash of the session cookie, not the cookie itself. The server uses authenticated encryption with a host-only key to store model credentials, GitHub refresh tokens and repository grants. Cached source and reviews are separate: they belong to one session but are not encrypted by Hodges. They expire with the session after one hour and are removed on sign-out.

The [session boundary tests](../../packages/server/test/sessions/boundaries.test.ts) check what reaches the renderer and which provider endpoints are allowed. The [storage tests](../../packages/server/test/sessions/storage.test.ts) cover restart, expiry and revocation; the [credential tests](../../packages/server/test/sessions/credentials.test.ts) cover token rotation.

**Desktop consequence.** The Electrobun [host](../../packages/desktop/src/app/main.ts) gives a revocable grant only to the bundled top-level [broker](../../packages/desktop/src/view/broker.ts). The Vue workspace runs in a separate sandboxed WebView2 frame. It must not be able to read the parent document or access native host objects. It receives one message port per named operation, not a native sender. The host checks the grant, request order and operation inputs; closing or replacing the document revokes its work.

WebView2 cannot resolve packaged `views://` subresources in a cross-site frame. A [loopback listener](../../packages/desktop/src/app/workspace-assets.ts) serves only the bundled UI files, with no account, repository or review API. The broker connects only its own frame at that listener's exact origin. The [vault](../../packages/desktop/src/account/profile-vault.ts) uses current-user Windows DPAPI; there is no plaintext fallback or import from Electron.

The Bun host [calls DPAPI directly](../../packages/desktop/src/account/windows-protection.ts). Starting PowerShell to decrypt the profile added about 220 ms to each repository operation on the comparison machine. The host still reads the encrypted file on each lookup rather than keeping a decrypted profile cache, so sign-out and token rotation retain their existing behaviour. The [compatibility test](../../packages/desktop/test/account/windows-protection.test.ts) checks that the two implementations can read each other's 2.x profiles.

**Limit.** Durable browser sessions support one server process with a private local volume, not multiple replicas. See [local data and logs](../local-data.md#sessions-and-storage) for volume permissions, key management and backup implications.
