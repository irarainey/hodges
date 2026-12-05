# 0007 — Keep Hodges read-only and open the provider website for comments

**Decision.** Neither the web app nor the desktop app requests repository write access. They do not edit files, push commits, draft or post comments, approve, vote or merge. This supersedes [the proposed in-app Send flow](0006-human-sent-comments.md).

**Why.** A reader can discuss a change without letting Hodges act as them. The repository provider already supplies the comment editor and applies the user's permissions when they post.

**Consequence.** Selecting diff lines sends nothing. The comment icon and **Comment on PR** (**Comment on MR** on GitLab) open a [provider link](../../packages/core/src/repository/links.ts) to the file and, where supported, the selected lines. The link never contains the selected text or a comment body. **Explain these lines** sends the selection to the configured model instead. Do not connect the historical posting prototype to HTTP or IPC.
