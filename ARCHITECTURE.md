# Architecture

The Vue application runs in a browser or an Electron renderer. At startup it selects one `ApiClient` for account and review requests. Both hosts call the same core analysis service. Platform-specific UI actions can use the browser API or a named preload method; [copying a device code](packages/web/src/pages/SignInPage.vue) is one example.

| Component     | Owns                                                                                | Read when changing it                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web           | Pages, UI state and client selection                                                | [Bootstrap](packages/web/src/main.ts), [session store](packages/web/src/stores/session.ts), [transport adapters](packages/web/src/api/)                                |
| Core          | Shared contracts, repository reads, device login and model reviews                  | [Live PR queue](packages/core/src/repositories.ts), [PR details and changed files](packages/core/src/pull-details.ts), [file diffs](packages/core/src/file-change.ts)  |
| Hosted server | Hono routes, session lifetime, provider endpoint policy and SSE                     | [Entry point](packages/server/src/main.ts), [routes](packages/server/src/app.ts), [sessions](packages/server/src/sessions.ts), [deployment](docs/hosted-deployment.md) |
| Desktop       | Window and sender trust, privileged operations, credential vault and preload bridge | [Main](packages/desktop/src/main.ts), [preload](packages/desktop/src/preload.ts), [vault](packages/desktop/src/vault.ts), [packaging](docs/windows-packaging.md)       |

The [shared API contract](packages/core/src/contracts.ts) serves both hosts. The separate [planned comment contract](packages/core/src/pull-requests.ts) is not used to read live PRs.

## Follow one connection test

1. The page calls the injected client with a text callback and cancellation signal. It does not select the host or parse a wire message.
2. In a browser, the HTTP adapter calls the API. The server resolves the cookie to a session, obtains its credentials and calls `AnalysisEngine`. Text and terminal events return over SSE. [Route tests](packages/server/src/app.test.ts) · [Stream tests](packages/web/test/connection.test.ts)
3. On desktop, the IPC adapter calls preload. Main obtains credentials from the vault and runs the same engine. Preload correlates text and cancellation with the request and removes its listener when finished. [Bridge tests](packages/desktop/test/preload.test.ts)
4. The [core adapter](packages/core/src/copilot.ts) owns the SDK client and its lifetime. The [smoke probe](packages/core/scripts/smoke.ts) exercises the SDK, platform CLI, tool dispatch and text deltas with a local simulated provider.

For a contract change, follow the affected operation through both paths. For a host-only change, start at that host's entry in the map.

## Follow one PR review

1. The [workspace controller](packages/web/src/review/pull-workspace.ts) distinguishes opening a PR from refreshing it: opening can start an automatic review; refreshing only updates the displayed evidence. A review requests one host job through the [hosted routes](packages/server/src/app.ts) or [desktop repository handlers](packages/desktop/src/repository-handlers.ts). Opening PR details may return a one-use [snapshot ticket](packages/core/src/pull-details.ts) for that session. The host checks the PR revision before reusing a recent snapshot; otherwise it fetches fresh evidence. It never trusts a diff supplied by the renderer.
2. Both hosts call the same [review coordinator](packages/core/src/review-selection.ts). It checks file fingerprints and [schedules](packages/core/src/review-scheduler.ts) missing assessments under both the session's limit and the process-wide ceiling of five model jobs. The [review cache](packages/core/src/review-cache.ts) is scoped to the authorised repository, PR and review profile. A file assessment can survive a new commit if its evidence still matches. Large PRs can also reuse a group's assessment when its full input matches. These bounded caches live in host memory and are cleared on sign-out or at session end.
3. As file assessments finish, the host sends progress over SSE on the web and request-scoped IPC on desktop. It checks the PR revision again before publishing the combined review. The client needs a terminal result for success; cancellation doesn't publish a partial PR assessment.
