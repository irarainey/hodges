---
description: "Review Hodges changes for clear ownership, simple design and justified complexity"
applyTo: "packages/**/*"
---

# Architecture review

Start with the behaviour being changed. Trace one real caller through to its result. Use the [architecture map](../../ARCHITECTURE.md) to find the owners; do not turn a small change into a repository-wide audit.

- **Keep responsibilities clear.** The UI owns presentation and interaction. Core owns provider reads, scoring and shared review rules. Each host owns its credentials, request validation and transport. When a shared operation changes, follow it through both HTTP and Electron IPC. Compare what the user sees on success, failure and cancellation, not whether the adapters look alike.
- **Prefer the simplest working design (KISS).** Can a reader follow the success path and tell who cancels the work or clears its state? Prefer direct calls and one owner for a rule. Share logic when callers must agree; keep genuinely different host policies separate.
- **Require a current need (YAGNI).** Before adding an interface, dependency, setting or extension point, name the caller or constraint that needs it today. A planned feature can justify a design decision without justifying a production implementation. Preserve agreed boundaries; do not wire up a feature to justify a stub.
- **Put code where a maintainer would look for it.** Start beside the feature that owns it. Move it to shared code when another caller needs the same behaviour. Name folders and files for their job; avoid general `utils` or `services` folders that hide who owns a change.
- **Split by responsibility.** Look for parts that change independently and can be verified separately. Follow the module size and ownership rules for [core](core-maintainability.instructions.md), [server](server-maintainability.instructions.md), [desktop](desktop-maintainability.instructions.md) or [web](web-maintainability.instructions.md).

For each finding, cite the file and line, describe a concrete consequence, and suggest the smallest useful change. Distinguish **fix now** (an observable problem) from **when next touched** (a maintenance cost). Name a focused check that would preserve behaviour; the [host boundary guide](host-boundaries.instructions.md) lists examples. If no material issue is supported, say so.
