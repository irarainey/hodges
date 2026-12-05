# 0007 — Keep Hodges read-only and open the provider website for comments

**Decision.** Hodges is a PR understanding tool. Neither the web app nor the desktop app requests repository write access. They do not edit files, push commits, draft or post PR comments, approve, vote or merge. This supersedes [the proposed in-app Send flow](0006-human-sent-comments.md).

**Why.** A reader can discuss a change without letting Hodges act as them. The repository provider already supplies the comment editor and applies the user's permissions when they post.

**Consequence.** Dragging across diff rows selects them locally. The comment icon and **Comment on PR** open a [provider link](../../packages/core/src/repository/index.ts). The link can identify the file and line range, but does not include selected text or a comment body. **Explain these lines** instead sends the selection to the configured model for an explanation in Hodges; it does not start a PR comment. Do not connect the historical posting prototype to HTTP or IPC.

On GitLab.com, **Comment on MR** opens the Changes tab at the first selected line. It doesn't post a note or carry the selected range's contents.
