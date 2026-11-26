# Architecture

The Vue application runs in a browser or an Electron renderer. At startup it selects one `ApiClient`. Both hosts call the same core analysis service; neither transport is the domain model.

| Component     | Owns                                                                                  | Read when changing it                                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web           | Pages, UI state and client selection                                                  | [Bootstrap](packages/web/src/main.ts), [session store](packages/web/src/stores/session.ts), [transport adapters](packages/web/src/api/)                                  |
| Core          | Browser-safe contracts, PR provider interface, device login and host-side SDK adapter | [Contracts](packages/core/src/contracts.ts), [providers](packages/core/src/pull-requests.ts), [runtime notes](README.md#copilot-runtime)                                 |
| Hosted server | Hono routes, session lifetime, provider endpoint policy and SSE                       | [Entry point](packages/server/src/main.ts), [routes](packages/server/src/app.ts), [sessions](packages/server/src/sessions.ts), [deployment](README.md#hosted-deployment) |
| Desktop       | Window and sender trust, privileged operations, credential vault and preload bridge   | [Main](packages/desktop/src/main.ts), [preload](packages/desktop/src/preload.ts), [vault](packages/desktop/src/vault.ts), [packaging](README.md#windows-store-package)   |

## Follow one connection test

1. The page calls the injected client with a text callback and cancellation signal. It does not select the host or parse a wire message.
2. In a browser, the HTTP adapter calls the API. The server resolves the cookie to a session, obtains its credentials and calls `AnalysisEngine`. Text and terminal events return over SSE. [Route tests](packages/server/src/app.test.ts) · [Stream tests](packages/web/test/connection.test.ts)
3. On desktop, the IPC adapter calls preload. Main obtains credentials from the vault and runs the same engine. Preload correlates text and cancellation with the request and removes its listener when finished. [Bridge tests](packages/desktop/test/preload.test.ts)
4. The [core adapter](packages/core/src/copilot.ts) owns the SDK client and its lifetime. The [smoke probe](packages/core/scripts/smoke.ts) exercises the SDK, platform CLI, tool dispatch and text deltas with a local simulated provider.

For a contract change, follow the affected operation through both paths. For a host-only change, start at that host's entry in the map.

## Follow one PR review

Both review buttons request one host job. Opening details may return a one-use, session-local snapshot ticket. For a recent, bounded snapshot the host checks the PR stamp and reuses its evidence; otherwise it reads fresh evidence. The renderer never supplies a trusted diff. The host verifies file fingerprints, schedules missing assessments within the session and process limits, reuses exact group evidence, and checks the PR stamp again before publishing. File progress travels over SSE on web and request-scoped IPC on desktop. A terminal result is required for success; cancellation never publishes a partial PR assessment.
