# 0006 — Only a human can send an edited review comment

**Status.** This decision sets the rules for planned in-app posting. The workspace opens the selected diff location on the provider website. It does not draft or post comments; publishing takes place on the website under the user's own sign-in.

**Decision.** A [draft](../../packages/core/src/pull-requests.ts) suggests what to check on a specific line and why. Show the rationale, confidence and whether the point is blocking or something to consider. Use `RiskAssessment` to limit suggestions: a few well-supported drafts for risky changes, none by default for low-risk changes. Only a new inline comment is in scope. Never approve, merge, vote or reply to an existing thread, including bot or agent comments.

**Human boundary.** The [editor](../../packages/web/src/components/CommentDraftEditor.vue) requires a read acknowledgement, changed text and an explicit Send. Confirmation covers that target and final text only. It is not a reusable posting permission.

**Permission boundary.** The [review session](../../packages/core/src/review-session.ts) requests a reader when opening a PR. Only Send may request a comment-capable provider. Reuse the grant within that user's PR session, never the confirmation. Denial must not fall back to broader credentials. Copilot device sign-in is separate from source-control authorization.

**Integration limit.** The live workspace has no comment endpoint. Any future posting endpoint must validate the session, target, edited body and one-time send at its HTTP/IPC boundary; a TypeScript brand on incoming JSON is not proof of consent.
