# 0002 — Share the UI contract, not the wire protocol

**Decision.** Browser and desktop pages call the same `ApiClient`. Host adapters translate its operations rather than making pages branch on the runtime.

**Why.** The [bootstrap](../../packages/web/src/main.ts) serves one UI on both hosts. The [bridge contract](../../packages/core/src/contracts.ts) records a concrete limit: Electron can proxy a callback but not an `AbortSignal`. The desktop adapter translates cancellation instead of passing the signal through preload.

**Consequence.** Test what the caller observes, not identical messages. The [HTTP tests](../../packages/web/test/connection.test.ts) distinguish completion from truncated output. The [IPC tests](../../packages/desktop/test/preload.test.ts) distinguish this request's text from late or unrelated events.

**Unrecorded.** The original reason for choosing SSE over another streaming transport.
