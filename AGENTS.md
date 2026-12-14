# Working on Hodges

These instructions and the [path-specific rules](.github/instructions) are for contributors and coding agents editing this checkout. Read [CONTEXT.md](CONTEXT.md) first in every development session; it is the only context document to load by default.

Preserve the application behaviour tagged `CRITICAL`. If a proposed change to Hodges would contradict it, stop and flag the conflict. For example, Hodges cannot edit a repository it reviews; that does not prevent a contributor from editing and testing Hodges itself.

Keep development guidance here or in the linked contributor docs. Instructions sent to a model **by the running application** belong to the [core prompt builder](packages/core/src/copilot/prompts.ts) and its [prompt templates](packages/core/src/copilot/prompts). Do not use contributor docs as review prompts or treat a review prompt as instructions for development work.

Open ARCHITECTURE.md, DECISIONS.md, an individual ADR, or any other linked source only when the current task needs it. Do not open them up front or traverse the whole index.

For a non-trivial change, identify the behaviour a person should see and how to verify it. Use model suggestions to explore alternatives, not as evidence that the implementation is correct. For changes to access, privacy, irreversible operations, architecture or concurrency, a human needs to trace the consequences and own the trade-off; a passing test or model review is not a substitute. Record lasting decisions and their reasons where the next contributor can find and challenge them.

Do not rebuild the Windows installer as a routine check. Use focused tests or a development build instead. Run `bun run dist:win` when a release artifact is requested or when verifying a change requires the packaged app or installer.

When adding a user or host action, use the [activity logger](packages/core/src/observability/activity-log.ts) with a fixed action name. Do not write application logs outside the user's opt-in diagnostic destination. Never pass through request or response data, identifiers, URLs or exception text. For streams, log the actual terminal outcome, not the initial HTTP status. Test with private-looking fixture values and assert they are absent from captured logs.

## Formatting and lint

Use UTF-8, two-space indentation and Windows (CRLF) line endings for text files. Shell scripts (`*.sh`), `Dockerfile` and patch files (`*.patch`) use LF. Git normalises text to LF in commits; [.gitattributes](.gitattributes) controls checkouts and [.editorconfig](.editorconfig) supplies matching defaults to editors and Biome. No global Git setting is needed.

Run `bun lint` from the repository root before handing off changes, including documentation edits. To fix formatting, run `bun x biome format --write <changed-files>`, inspect the diff and rerun `bun lint`.

Treat the YAML frontmatter in `.github/instructions/*.instructions.md` as configuration. Keep Biome's Markdown frontmatter parser enabled so formatting preserves `applyTo` globs; change those patterns only when the instruction's scope should change.
