# Hodges

Hodges is a PR understanding tool, not a PR review tool. Explain what changed in a GitHub or Azure DevOps pull request and why it matters. Use ratings and diff notes to guide the reader, not to decide whether a change is ready to merge. An explanation can find no issues; don't invent a warning or follow-up to fill space. Reserve local diff notes for concrete, serious problems in the change, not style preferences or speculative edge cases. The workspace opens diff locations on the provider website for commenting. It does not draft or post PR comments.

## Constraints

- `CRITICAL` — Never approve, merge or vote on a PR. Never post autonomously or reply to bot or agent comments. For the planned comment feature, the only permitted PR write is a review comment a person has read, edited and explicitly sent. [Reason](docs/adr/0006-human-sent-comments.md)
- `CRITICAL` — Use read-only source-control access. In the planned comment flow, request comment access only on the first explicit Send; a grant never authorizes a later send on its own. [Permission boundary](packages/core/src/review-session.ts)
- `CRITICAL` — Keep one browser-safe UI contract for web and desktop. Preserve completion, failure and cancellation across HTTP and IPC; an interrupted stream is not success. [Reason](docs/adr/0002-one-ui-contract.md)
- `CRITICAL` — Credentials belong to the host. Do not persist them in the renderer, log them, or return exchanged tokens to it. Desktop persistence requires OS-backed encryption; there is no plaintext fallback. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Isolate hosted credentials and work by session. Preserve cookie, origin, input and expiry checks; allow hosted bring-your-own-key requests only to operator-approved endpoints. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Keep the Electron renderer sandboxed and context-isolated, with Node integration off. Validate the sender and input in main; never expose raw IPC or filesystem access. Render untrusted output as text. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Run the connection probe with explicit credentials in an isolated environment and working directory. No ambient login, general shell or repository tools. Tests must not use a developer's account. [Reason](docs/adr/0004-isolated-probe.md)
- `CRITICAL` — Keep the pinned Copilot SDK behind the core adapter and ship its matching platform runtime. Do not silently substitute a different SDK. [Reason](docs/adr/0005-sdk-runtime.md)

## Load on demand

- `IMPORTANT` — Changing responsibilities or a cross-host operation: [architecture and component map](ARCHITECTURE.md).
- `IMPORTANT` — Reviewing a design or deciding whether to split or share code: [architecture review checklist](.github/instructions/architecture-review.instructions.md).
- `IMPORTANT` — Reconsidering a constraint: [decision index](DECISIONS.md). Open only the relevant record.
- `REFERENCE` — Setup, deployment and checks: [README](README.md). Shared API shapes: [contracts](packages/core/src/contracts.ts). Live [repository queues](packages/core/src/pull-queue.ts) are separate from the [diff and comment contracts](packages/core/src/pull-requests.ts).
