# 0007 — Keep Hodges read-only and open the provider website for comments

**Decision.** Hodges is a PR understanding tool. Neither the hosted service nor the desktop app requests repository write access. They do not edit files, push commits, draft or post PR comments, approve, vote or merge. This supersedes [the proposed in-app Send flow](0006-human-sent-comments.md).

**Why.** A reader can discuss a change without letting Hodges act as them. GitHub or Azure DevOps already provides the comment editor and applies the user's permissions when they post.

**Consequence.** Dragging across diff rows selects them locally. The comment icon and **Comment on PR** open a [provider PR link](../../packages/core/src/repositories.ts) without a comment body. The selection stays in Hodges. **Explain these lines** uses the configured model to explain the selection in Hodges; it does not start a PR comment. Do not connect the historical posting prototype to HTTP or IPC.
