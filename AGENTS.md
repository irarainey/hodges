# Repository context

Read [CONTEXT.md](CONTEXT.md) first in every session. It is the always-on source of truth and the only context document to load by default. Do not ask for information it already contains.

Anything tagged `CRITICAL` is binding. If a change would contradict it, stop and flag the conflict rather than working around it.

Open ARCHITECTURE.md, DECISIONS.md, an individual ADR, or any other linked source only when the current task needs it. Do not open them up front or traverse the whole index.

For a non-trivial change, identify the behaviour a person should see and how to verify it. Use model suggestions to explore alternatives, not as evidence that the implementation is correct. For changes to access, privacy, irreversible operations, architecture or concurrency, a human needs to trace the consequences and own the trade-off; a passing test or model review is not a substitute. Record lasting decisions and their reasons where the next contributor can find and challenge them.

When adding a user or host action, use the [activity logger](packages/core/src/observability/activity-log.ts) with a fixed action name. Do not write application logs outside the user's opt-in diagnostic destination. Never pass through request or response data, identifiers, URLs or exception text. For streams, log the actual terminal outcome, not the initial HTTP status. Test with private-looking fixture values and assert they are absent from captured logs.

## Formatting and lint

Use UTF-8, two-space indentation and Windows (CRLF) line endings for text files. Shell scripts (`*.sh`) and `Dockerfile` use LF so they also run on Linux. Git normalises text to LF in commits; [.gitattributes](.gitattributes) controls checkouts and [.editorconfig](.editorconfig) supplies matching defaults to editors and Biome. No global Git setting is needed.

Run `bun lint` from the repository root before handing off changes, including documentation edits. To fix formatting, run `bun x biome format --write <changed-files>`, inspect the diff and rerun `bun lint`.

Treat the YAML frontmatter in `.github/instructions/*.instructions.md` as configuration. Keep Biome's Markdown frontmatter parser enabled so formatting preserves `applyTo` globs; change those patterns only when the instruction's scope should change.
