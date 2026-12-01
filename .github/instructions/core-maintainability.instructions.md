---
description: "Keep core modules small, cohesive and easy to navigate"
applyTo: "packages/core/src/**/*.ts,packages/core/test/**/*.ts"
---

# Core module boundaries

- Aim for 300 lines or fewer. `bun lint` enforces a 400-line ceiling for core TypeScript source, including imports, comments and blank lines. Split by responsibility before reaching it; do not compress code or remove useful explanations to fit.
- Put implementation files in their owning feature directory, not directly in `src`. For example, `pulls/list` reads the open PR list, `pulls/snapshots` assembles revision-pinned inputs, `review/files` assesses individual patches, and `review/overview` combines them. Keep a job's cancellation, progress and mutable state with its owner.
- Give a shared rule one implementation. Extract it alongside the feature that owns it when two callers must agree; don't combine similar-looking code with different permission checks, retry policies or failure semantics. Avoid catch-all `utils` or `services` folders.
- Preserve the `@workspace/core` entry points used by the hosts and UI. Map each public subpath directly to its feature module in [`package.json`](../../packages/core/package.json); do not add a root forwarding file when moving it. Inside a feature, import from the owning module rather than its public re-export. Keep browser-facing values free of Node and SDK dependencies, and use type-only imports for host-side shapes.
- Mirror the feature under `test`: for example, put file-review tests in `test/review/files` and report parsing tests in `test/review/reports`. Place integration tests with the feature whose behaviour they verify, script tests in `test/scripts`, and fixtures used by multiple suites in `test/fixtures`.
- Verify a split through its existing caller. Use the affected core tests and any host or renderer tests that exercise the public boundary; keep the same results, errors and cancellation behaviour.
