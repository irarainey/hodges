# 0002 — Share the UI contract, not the wire protocol

**Decision.** Browser and desktop pages use the same `ApiClient` for account and review requests. Its adapters translate HTTP and IPC so pages don't need to know the transport. This is not a rule against platform-specific UI actions: the [device sign-in component](../../packages/web/src/account/GitHubDeviceChallenge.vue) uses the browser clipboard or a named desktop bridge method to copy a device code.

**Why.** The [bootstrap](../../packages/web/src/app/main.ts) serves one UI on both hosts. The [desktop bridge](../../packages/desktop/src/ipc/desktop-bridge.ts) translates cancellation into a request ID instead of passing browser callbacks or an `AbortSignal` to the host.

**Consequence.** Test what the caller observes, not identical messages. The [HTTP tests](../../packages/web/test/api/connection.test.ts) distinguish completion from truncated output. The [IPC tests](../../packages/desktop/test/ipc/preload-streams.test.ts) distinguish this request's text from late or unrelated events.

**Unrecorded.** The original reason for choosing SSE over another streaming transport.
