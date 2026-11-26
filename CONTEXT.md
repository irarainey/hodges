# Hodges

Hodges helps a person understand agent-written changes. Setup connects a model account and verifies read access to GitHub or Azure DevOps repositories. A host-scheduled PR review compares the description and commits against changed code and the individual file assessments. The host reuses matching file evidence across revisions and matching group evidence across syntheses, scoped to the authorized repository, PR and review profile. It checks the PR revision before publishing and discloses unavailable and partial evidence. Application preferences select short, medium (default) or long reviews with the same two-paragraph template, switch generation to manual requests and limit concurrent reviews to 1–5. The separate connection test uses a fixed demonstration diff. Posting comments is not implemented.

## Constraints

- `CRITICAL` — Never approve, merge or vote on a PR. Never post autonomously. The only PR write is a review comment a person has read, edited and explicitly sent. Never reply to bot or agent comments. [Reason](docs/adr/0006-human-sent-comments.md)
- `CRITICAL` — Request read-only source-control access by default. Request comment access only on the first explicit Send; a grant never authorizes a later send on its own. [Permission boundary](packages/core/src/review-session.ts)
- `CRITICAL` — Keep one browser-safe UI contract for web and desktop. Preserve completion, failure and cancellation across HTTP and IPC; an interrupted stream is not success. [Reason](docs/adr/0002-one-ui-contract.md)
- `CRITICAL` — Credentials belong to the host. Do not persist them in the renderer, log them, or return exchanged tokens to it. Desktop persistence requires OS-backed encryption; there is no plaintext fallback. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Isolate hosted credentials and work by session. Preserve cookie, origin, input and expiry checks; allow hosted bring-your-own-key requests only to operator-approved endpoints. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Keep the Electron renderer sandboxed and context-isolated, with Node integration off. Validate the sender and input in main; never expose raw IPC or filesystem access. Render untrusted output as text. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Run the connection probe with explicit credentials in an isolated environment and working directory. No ambient login, general shell or repository tools. Tests must not use a developer's account. [Reason](docs/adr/0004-isolated-probe.md)
- `CRITICAL` — Keep the pinned Copilot SDK behind the core adapter and ship its matching platform runtime. Do not silently substitute a different SDK. [Reason](docs/adr/0005-sdk-runtime.md)

## Load on demand

- `IMPORTANT` — Changing responsibilities or a cross-host operation: [architecture and component map](ARCHITECTURE.md).
- `IMPORTANT` — Reconsidering a constraint: [decision index](DECISIONS.md). Open only the relevant record.
- `REFERENCE` — Setup, deployment and checks: [README](README.md). Shared API shapes: [contracts](packages/core/src/contracts.ts). Live [repository queues](packages/core/src/repositories.ts) are separate from the [diff and comment contracts](packages/core/src/pull-requests.ts).
