# Catch up after a push

Yesterday you understood how the editor handles a failed save. Today the author says they've fixed it. You probably want to see the fix, not read yesterday's explanation again. **Refresh** finds out what arrived; **Review** asks a model what it means.

## Find what's new

While the workspace is open, Hodges checks the selected repository every ten minutes by default, even if the window is in the background. The status bar shows **Refreshing PRs…** during the check. New PRs appear, closed PRs drop off the list, and comments and approvals update.

If the PR you're reading has closed or merged, its detail pane closes. If its source branch has a new commit, Hodges updates the review without waiting for you to reopen it, provided **Automatically review PRs and files** and **Re-review when the PR head changes** are both on. Refreshing another PR, or finding only a title, comment or approval change, doesn't start a review.

To check sooner, open a PR card's **…** menu and choose **Refresh PR**, or choose **Refresh all pull requests** beside the repository picker. Manual and automatic refresh keep your active filters. The manual actions still work if you turn off automatic refresh in [Preferences](preferences.md#refresh-the-list-of-open-prs).

Open **Commits** and expand the latest commit (the **head**). Its review compares that commit with the one immediately before it, not with the whole PR. For a merge commit it compares with the first parent. If several commits arrived together, use **Overview** for the combined PR change. **Review history** keeps earlier commit explanations separate from the current rating.

## Know what gets reviewed again

Reopening a completed, current review doesn't repeat its assessments. If the description check was interrupted, automatic review can finish that check without reviewing the files again. After a push, Hodges normally reuses completed file reviews and chats where the evidence and settings still match. It reviews new or changed files and updates the overview, which tells you how many files needed a new review. Earlier ratings are marked as previous until checked. Line notes only appear on the diff they describe.

Suppose yesterday's review covered the editor, storage and tests. Today's commit changes only the editor's timeout handler. With the same settings and unchanged evidence for the other two files, Hodges can reuse those reviews. Read the editor diff to inspect the fix, **Commits** for what this commit did, and **Overview** for whether the combined change now keeps the draft. There's no need to choose **Review again** just because someone pushed.

By default, the latest commit gets its own review after the overview. To choose when either review runs, go to **Preferences → General**. Turn off **Re-review when the PR head changes** for the PR, or **Review the head commit after a PR review** for the commit. You can still choose **Review PR** or **Review commit** when you need it.

## Ask for a fresh explanation

**Review again** on a completed PR reviews its files again and writes a new overview, even at the same commit. Use it on just one file if that's all you want to reconsider. The previous overview is then out of date; in manual mode, choose **Review PR** to update it. **Retry review** starts another attempt after a failure. Both make new model calls; neither is needed just to reread a saved review.

[Adjust your review preferences](preferences.md) · [Guide contents](../../USERGUIDE.md)
