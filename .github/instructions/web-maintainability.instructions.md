---
description: "Keep shared renderer features, styles and tests organized by responsibility"
applyTo: "packages/web/src/**/*,packages/web/test/**/*"
---

# Renderer module boundaries

- Aim for at most 300 lines per file. `bun lint` enforces a 400-line ceiling on renderer TypeScript, Vue and CSS source, including blank lines and the entire single-file component. Extract a behaviour, view or style group rather than packing more onto a line.
- Put components, stores and helpers beside the feature that owns them. Keep generic UI primitives in `components/ui`, shared text rendering in `content`, and host transport in `api`. The browser and Electron use the same pages and review controllers.
- The [repository controller](../../packages/web/src/workspace/pull-workspace.ts) outlives its visible pane; switching repositories must not cancel work. [Selected PR details](../../packages/web/src/workspace/selected-pull.ts) own their load versions, previews and cleanup. Keep model work out of presentation components.
- Keep Monaco behind a dynamic import from the diff viewer. Editor input, annotation and rendering code belongs in `diff/editor`; don't import Monaco at app startup for a type.
- Add shared styles to the owning file under `styles`. Keep the [entry stylesheet](../../packages/web/src/styles/index.css) in cascade order, and keep Tailwind scanning all of `src` for both hosts.
- Mirror the source feature under `test`. Put shared setup alongside the suites that use it, and verify behaviour through the public controller, component or transport rather than its internal helpers.
