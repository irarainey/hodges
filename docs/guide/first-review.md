# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

Choose a repository in the workspace. Its open PRs appear in the order GitHub or Azure DevOps returns them, not in risk order. Each card shows the source and target branches, commits ahead (**↑**) and behind (**↓**), and the last completed rating. A dash means “unknown”, not zero.

Choose **Filter pull requests** to narrow the list by **Author**, **PR number**, **State** (Draft or Not draft), **Title** or **My approval**. Choose **Filter** to add the tag. For example, an author tag and a draft tag show only that author's drafts. Two author tags match either author. PR numbers match exactly, and titles match any part of the text regardless of case. Remove a tag or choose **Clear filters** to widen the list. Filtering doesn't close the PR you're reading or stop its review.

Under **My approval**, choose **Approved** to see PRs the connected repository account has approved. Choose **Unapproved** to see the rest, including PRs where Hodges can't confirm your approval. A teammate's vote doesn't affect either filter.

Each card puts **Description** beside **Overview risk**. A PR can have a low-risk change and an incorrect description, or a risky change with a clear description. The two results aren't combined into one score. **Comments**, **Draft** and **Merge conflicts** appear as small icons beside the author; hover for their labels. Being behind the target isn't proof of a conflict, and a missing conflict icon isn't a guarantee the PR can merge.

Open the **…** menu on a card to refresh, review or cancel without opening the PR. **Not reviewed** means Hodges hasn't completed a review; **Partially reviewed** means some files have results but the PR overview isn't ready.

**Comments** means the PR already has a discussion on the repository website, not a chat with Hodges. In the main pane, **Approved by you** means your repository account has a current approval there (including Azure's “approve with suggestions”). Reopen the PR or use **Refresh PR** to check again. Hodges doesn't post comments or cast votes.

Automatic reviews are on by default. **To read the diff without sending code to a model, turn off Preferences → General → Automatically review PRs and files before opening the PR.** You can then browse **Files** and choose **Review PR** only when you want an explanation.

### What a review shares

A review sends your model provider the PR title, description, file paths and changes, including documents. A file review can also include unchanged lines and excerpts from related files, such as a test that might disprove a concern. The overview can include text from reviewed files. A commit review includes the commit message and its changes. This is true whether you start a review or it starts automatically. If the material shouldn't go to your provider, keep automatic reviews off and don't send it through a manual review, line explanation or chat.

## Start with the promise

Read the PR description for the author's reason for the change. If that context is in a linked issue or work item, open it separately; Hodges doesn't read the linked discussion.

In **Overview**, follow how the storage code reports a failed save and what the editor does next. If the overview isn't ready, you can already read completed file explanations. [How a PR review runs](review-order.md) shows what finishes first and why.

Below the explanation in **Hodges says…**, **Files at each risk level** counts each reviewed file once. **What the diff notes flag** groups notes on changed lines by what could go wrong. Two “Data loss” notes in one file count as two notes but only one file. The counts appear as file reviews finish, even before the overview is ready. Queue filters don't change them.

The **Description** badge compares the PR's title and description with the changes. **Clear** means the wording describes the main change; **Good** means it also gives useful specifics about the purpose, scope or effect. **Misleading** means a reader could come away with the wrong impression. **Incorrect** means the evidence contradicts a central claim. For example, “retry saves” is not the same promise as “keep the draft if every retry fails”. The badge is about the wording, not the safety of the code. **No description provided** means there was no description to assess.

Read the coverage beneath the summary before relying on it. It tells you how many eligible files were reviewed and whether any diffs were missing or partial. On a large PR, the overview may use selected file summaries instead of full diffs. If the editor file was left out of the overview, go to **Files** for its own review. If the diff itself is incomplete, check the missing part in the repository.

## Follow one behaviour into the diff

1. In **Files**, expand the editor file. Read its explanation, then choose **Diff** to see the additions and deletions. You can read them side by side or in one column. Switching views doesn't call the model.
2. Find the line that clears the draft. Does it run after every save attempt, or only after a successful one? Select the lines and choose **Explain these lines** if you need help with the condition.
3. Check whether autosave uses the same function as the **Save** button. If it does, the change matters in both places. If a caller isn't in the diff, read it in the repository.
4. Look for or run a test that lets the save time out, then checks that the draft is still there.

You may finish with an explanation you can give someone else, or with a precise question the diff doesn't answer. Either is more useful than treating a rating as approval.

### Choose the view that helps you compare

Use **Side by side** to follow a replacement: the old condition is under **Before** and the new one under **After**. Choose **Unified** to follow the order of the surrounding lines in a single column; `-` marks what was removed and `+` what was added. If a preview has no complete block to compare side by side, Hodges shows the unified excerpt instead. Switching views doesn't retrieve missing lines.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
