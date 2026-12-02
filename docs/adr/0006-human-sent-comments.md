# 0006 — Only a human can send an edited review comment

**Status: superseded by [0007 — Keep Hodges read-only](0007-read-only-comment-handoff.md).** This was a proposal for in-app posting, not a feature of the live workspace.

**Original proposal.** Hodges would suggest a [draft](../../packages/core/src/comment-prototype/pull-request.ts) for a specific line. The [editor](../../packages/web/src/comment-prototype/CommentDraftEditor.vue) would require the reader to acknowledge and edit it before selecting Send. Confirmation was for one target and one final text only.

**Why it was superseded.** Even one confirmed send would require a comment-capable credential. The [prototype session](../../packages/core/src/comment-prototype/session.ts) was never connected to the live hosts. The website handoff lets readers comment without granting Hodges that permission.
