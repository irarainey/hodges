---
description: "Hodges UI styling, wording and interaction across browser and Electron"
applyTo: "packages/web/src/**/*.vue,packages/web/src/**/*.css,packages/web/index.html"
---

# UI and interaction

- Use Tailwind and the shared tokens and control styles in [style.css](../../packages/web/src/style.css) for both hosts. Keep the dark default and saved light theme. Use zinc neutrals for the shell, panels, inset fields and dividers; use sky for links, selection, primary actions and focus. For status and actions, use emerald for success, amber for caution and red for errors or destructive actions. Review ratings use their own five-level palette from the shared stylesheet. Always name the status or rating; colour alone is not enough.
- Keep surfaces flat, with compact spacing in 0.25rem steps, system sans text and readable, selectable review content. Use monospace for code and tabular figures for changing numeric readouts. Group related controls; give one primary action a filled button and keep secondary actions such as Cancel neutral. Change shared primitives once, not per page.
- Use labelled native controls. Show short, fixed choices as radio rows; use a select for longer lists. Distinguish unavailable actions (disabled) from irrelevant inputs (absent, e.g. the API key during GitHub sign-in). Check keyboard traversal and visible accent focus in both themes; never remove focus indication.
- Prefer inline editing and contextual feedback. Say what is pending, distinguish cancellation from failure, and give a next step on error. Reserve dialogs for decisions that need them; Escape cancels and focus returns to the opener. Enter may submit a safe form. For PR comments, use the [provider website handoff](../../docs/adr/0007-read-only-comment-handoff.md), not an in-app editor.
- Use familiar review terms, plain verbs and sentence case for commands and explanations (for example, **Review file**). Use **Review again** after a successful review and **Retry review** after a failure. Use `…` when a command opens a further prompt, not for immediate actions. Keep labels consistent between a page and its menu.
- Use **Refresh** for fetching repository updates and **Review** for asking a model to explain changes. A **review note** stays in Hodges; **Comment on PR** opens the provider website. Keep tooltips, accessible names and the [user guide](../../USERGUIDE.md) in step with visible controls.
- Keep native window actions in the [desktop title bar](../../packages/web/src/components/DesktopTitleBar.vue), out of browser mode. Leave the empty bar draggable, controls and open menus non-draggable, and icon-only buttons keyboard-operable and named.

Adapted from [Silverdaw's design decision](https://github.com/irarainey/silverdaw/blob/HEAD/docs/adr/0012-ui-ux-design-system.md) and [scoped styling guide](https://github.com/irarainey/silverdaw/blob/HEAD/.github/instructions/ui-ux-styling.instructions.md).
