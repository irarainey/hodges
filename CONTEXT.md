# Development context for Hodges

This is a contributor's guide, not a prompt loaded by Hodges. Hodges helps developers understand changes to their codebase. They can review a pushed branch while working on it, or a pull or merge request once it's open. Both paths help a developer follow behaviour across files and check it in the diff, especially when a coding agent wrote the changes. Success is a developer who can explain the change, not a bot that fills a PR with comments.

Hodges uses ratings and diff notes to guide the reader, not to decide whether a change is ready to merge. Its reviews assess what the change does, not who wrote it. An explanation can find no issues. Local diff notes are for concrete, serious problems in the change, not style preferences or speculative edge cases.

Apply [Human-First Engineering](https://humanfirstengineering.dev/framework) when designing features, writing UI copy or changing prompts. Could someone new to this code follow the explanation back to the change, see where the evidence ends and disagree with the model? Keep that path open. A model rating describes the supplied change; it is not a measure of the author's skill or a team approval policy.

## Product constraints contributors must preserve

- `CRITICAL` — Both Hodges hosts have read-only access to the repositories users connect for review. Neither may request write permission, edit repository files, push commits, draft or post PR or MR comments, reply to threads, approve, merge or vote. **Comment on PR** (**Comment on MR** for GitLab) opens the provider website; the user writes and posts there under their own sign-in. [Decision](docs/adr/0007-read-only-comment-handoff.md)
- `CRITICAL` — Keep one browser-safe UI contract for web and desktop. Preserve completion, failure and cancellation across HTTP and IPC; an interrupted stream is not success. [Reason](docs/adr/0002-one-ui-contract.md)
- `CRITICAL` — Credentials belong to the host. Do not persist them in the renderer, log them, or return exchanged tokens to it. Desktop persistence requires OS-backed encryption; there is no plaintext fallback. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Isolate hosted credentials and work by session. Preserve cookie, origin, input and expiry checks; allow hosted bring-your-own-key requests only to operator-approved endpoints. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Keep the desktop workspace sandboxed and isolated from native bindings, with no Node or Bun integration. Validate the sender and input in the host; never expose raw IPC or filesystem access to the workspace. Render untrusted output as text. [Reason](docs/adr/0003-host-trust.md)
- `CRITICAL` — Run the connection probe with explicit credentials in an isolated environment and working directory. No ambient login, general shell or repository tools. Tests must not use a developer's account. [Reason](docs/adr/0004-isolated-probe.md)
- `CRITICAL` — Keep the pinned Copilot SDK behind the core adapter and ship its matching platform runtime. Do not silently substitute a different SDK. [Reason](docs/adr/0005-sdk-runtime.md)

## Load on demand

- `IMPORTANT` — Changing responsibilities or a cross-host operation: [architecture and component map](ARCHITECTURE.md).
- `IMPORTANT` — Reviewing a design or deciding whether to split or share code: [architecture review checklist](.github/instructions/architecture-review.instructions.md).
- `IMPORTANT` — Reconsidering a constraint: [decision index](DECISIONS.md). Open only the relevant record.
- `REFERENCE` — Setup, deployment and checks: [developer guide](DEVELOPERGUIDE.md). Shared API shapes: [contracts](packages/core/src/contracts/api.ts). Live repository reads: [open PR list](packages/core/src/pulls/list/read-page.ts).
