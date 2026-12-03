# Catch up after a push

Yesterday you understood how the editor handles a failed save. Today the author says they've fixed it. You probably want to see the fix, not read yesterday's explanation again. **Refresh** finds out what arrived; **Review** asks a model what it means.

## Find what's new

While the workspace is open, Hodges checks the selected repository every five minutes by default, even if the window is in the background. New PRs appear, closed PRs drop off the list, and comments and approvals update. To check sooner, choose **Refresh PR** from a card's **…** menu or **Refresh all pull requests** beside the repository picker. Refresh keeps your filters.

If the PR you're reading has closed or merged, its detail pane closes. If its source branch has a new commit, Hodges updates the review without waiting for you to reopen it, provided **Automatically review PRs and files** and **Re-review when the PR head changes** are both on. With automatic reviews and **Recheck edited PR descriptions** on, a title or description edit on the same revision reruns only the description check. Refreshing another PR, or finding only a comment or approval change, doesn't start a review.

Open **Commits**, expand the latest commit (the **head**) and choose **Review again**. Its review compares that commit with the one immediately before it, not with the whole PR. For a merge commit it compares with the first parent. If several commits arrived together, use **Overview** for the combined PR change. **Review history** keeps earlier commit explanations separate from the current rating.

## Know what gets reviewed again

Reopening a current review doesn't repeat completed assessments. After a push, Hodges reuses file reviews and their chats when the evidence and settings still match. One exception is a file where Hodges checked a possible serious finding: even if its diff hasn't changed, a caller or safeguard in another file might have. The overview tells you how many file reviews were reused. Earlier ratings are marked as previous; line notes only appear on the diff they describe.

Suppose yesterday's review covered the editor, storage and tests. Today's commit changes only the editor's timeout handler. With the same settings and unchanged evidence for the other two files, Hodges can reuse those reviews. Read the editor diff to inspect the fix, **Commits** for what this commit did, and **Overview** for whether the combined change now keeps the draft. There's no need to choose **Review again** just because someone pushed.

## Ask for a fresh explanation

At the same commit, **Review again** in the PR toolbar beside **Conversations** starts a whole review: it reviews the files again, writes a new overview, and checks the description if present. **Review again** inside the **Overview** panel rewrites only the overview. It uses saved file reviews that still match the changes and review settings. If any needed review is missing, use the whole-review button in the toolbar.

To reconsider one file, choose **Review again** on its row in **Files**. You don't need to open the diff first. If it's already open, it stays in place and shows progress. The file says **Reviewing…** whether you started it on its own or as part of a PR review. **Cancel review** stops the review that started the work: just that file for a standalone review, or the whole PR for a PR review. The button's tooltip tells you which.

A file review doesn't start another PR overview, even with automatic reviews on. If the file evidence or models change on the same commit, the overview still shows its saved rating. Choose **Review again** on **Overview** when you want it to use the latest file reviews. Only a change to the PR's source commit marks the rating **Previous risk**.

[Adjust your review preferences](preferences.md) · [Guide contents](../../USERGUIDE.md)
