# 0005 — Package the pinned SDK with its platform runtime

**Decision.** Keep the requested SDK pinned behind the [core adapter](../../packages/core/src/copilot/service.ts). Both the hosted process and the Electrobun desktop host run on Bun. The [core manifest](../../packages/core/package.json) is authoritative for the SDK version.

**Why.** The original compatibility probe did not require a Node fallback on the server. The [smoke check](../../DEVELOPERGUIDE.md#copilot-runtime) exercises the installed SDK and CLI on Bun. The desktop package includes real filesystem paths for native libraries and the sidecar.

**Packaging consequence.** [Staging](../../packages/desktop/scripts/stage-runtime.ts) copies the SDK and its Windows x64 dependencies rather than shipping links into a developer's checkout. Both Windows packages include these files under `Resources\app\bun\node_modules`, beside the bundled host. Users don't install the SDK separately.

The [production trim](../../packages/core/scripts/trim-sdk-tools.ts) omits bundled search tools and browser/computer automation plugins from the pinned Windows and Linux x64 packages. Hodges supplies its own review evidence and disables built-in and MCP tools. Keep the native runtime, authentication libraries and notices. Other architectures and SDK versions keep the default tool payload until their packaged runtimes are verified.

**SDK v2.** Hodges starts the protocol-4 runtime for `@microsoft/copilot-sdk` as a separate process and communicates over stdio. Each job needs an isolated environment, and terminating a timed-out model must not stop the host or another review. For bring-your-own-key sessions, disable the Copilot model catalog and route only to the named provider; pass the selected deployment ID unchanged on the wire.

**V2 output.** Stream only when there is a text consumer. Pilot JSON Schema on overview grouping, not file ratings: the host must still validate evidence coverage. Remember an explicit rejection only for that runtime and model. Compare validation failures per send in [opt-in diagnostics](../diagnostics.md#a-review-is-slow) before extending schema use.

**Turn limits.** Leave `execution.maxToolTurns` unset. The [loopback benchmark](../../packages/core/scripts/bench-batch.ts) observed one logical turn per tool-free send, even when a correction required another send. The connection probe needs two turns for its sample tool. A turn cap would not limit SDK-internal retries or tokens. Revisit if `agentTurns` grows relative to `sdkSends` on real reviews.

**Token renewal.** Keep refresh credentials in the host. The v2.0.11 `github.tokenProvider` callback requires a known remaining lifetime of more than an hour, including after validation. Some connections have no expiry; [Hodges's refresh logic](../../packages/core/src/auth/github-login.ts) normally rotates only within 30 seconds of expiry. Returning the same nearly expired token or inventing a lifetime would make sign-in less reliable. Revisit for long jobs with observed expiry failures; any callback must check the current sign-in on each acquisition, including after sign-out or account replacement.
