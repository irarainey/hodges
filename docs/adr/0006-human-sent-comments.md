# 0006 — Only a human can send an edited review comment

**Decision.** Analysis produces a [draft](../../packages/core/src/pull-requests.ts), not a PR operation. Use the [draft-volume policy](../../DECISIONS.md). A draft targets a PR and a location in a specific diff, not a conversation thread. Neither provider offers approval, merge, vote or reply operations.

**Human boundary.** The [editor](../../packages/web/src/components/CommentDraftEditor.vue) requires a read acknowledgement, changed text and an explicit Send. Confirmation covers that target and final text only. It is not a reusable posting permission.

**Permission boundary.** The [review session](../../packages/core/src/review-session.ts) requests a reader when opening a PR. Only Send may request a comment-capable provider. Reuse the grant within that user's PR session, never the confirmation. Denial must not fall back to broader credentials. Copilot device sign-in is separate from source-control authorization.

**Integration limit.** The [live PR queue](../../packages/core/src/repositories.ts) reads repository metadata and open PRs. It does not fetch diffs or post comments. A future posting endpoint must validate the session, target, edited body and one-time send at its HTTP/IPC boundary; a TypeScript brand on incoming JSON is not proof of consent.
