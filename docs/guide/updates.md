# Catch up after a push

Yesterday you understood how the editor handles a failed save. Today the author says they've fixed it. You probably want to see the fix, not read yesterday's explanation again. **Refresh** finds out what arrived; **Review** asks a model what it means.

## Find what's new

While the workspace is open, Hodges checks the selected repository every five minutes by default, even if the window is in the background. New PRs appear, closed PRs drop off the list, and comments and approvals update. To check sooner, choose **Refresh PR** from a card's **…** menu or **Refresh all pull requests** beside the repository picker. Refresh keeps your filters.

If the PR you're reading has closed or merged, its detail pane closes. If its source branch has a new commit, Hodges updates the review without waiting for you to reopen it, provided **Automatically review PRs and files** and **Re-review when the PR head changes** are both on. With automatic reviews and **Recheck edited PR descriptions** on, a title or description edit on the same revision reruns only the description check. Refreshing another PR, or finding only a comment or approval change, doesn't start a review.

Open **Commits** and choose **Review** on any commit row, or **Review again** if that commit already has a review. Each row shows the commit date and time in your local time zone when the provider supplies it. **HEAD** beside the short commit ID marks the latest commit. Only its current review supplies the rating on the **Commits** tab; reviewing an older commit won't change it.

You can start or cancel a review without expanding the commit. Expand it to read the commit message and its current review, if available. A new review replaces the explanation shown for that commit. The review compares the commit with its first parent, not with the whole PR. If several commits arrived together, use **Overview** for the combined PR change.

## Know what gets reviewed again

Reopening a current overview doesn't rerun its file reviews. After a push, Hodges can reuse a file review and its chat when the diff, context and settings still match. A file that needed a second check for a serious finding is reviewed again: a caller or safeguard might have changed elsewhere. The overview shows how many file reviews were reused. Notes are only attached to the diff they describe.

Suppose today's push changes only the editor's timeout handler. Open the editor diff to inspect that fix, **Commits** to see what the latest commit did, or **Overview** to understand the whole PR. If automatic re-review is off, the saved overview stays available until you request a new one.

## Ask for a fresh explanation

To repeat a completed review on the same commit, choose **Review again** in the PR toolbar beside **Conversations**. Hodges reviews the files again, writes a new overview and checks the description if present. **Review again** inside the **Overview** panel rewrites only the overview, using saved file reviews that still match the changes and settings. If a needed review is missing, use the whole-review button in the toolbar.

To reconsider one file, choose **Review again** on its row in **Files**. You don't need to open the diff first. If it's already open, it stays in place and shows progress. If you cancel the file re-review or it fails, the last saved file review reappears. **Cancel review** stops just that file for a standalone review, or the whole PR if that's what started the work. The button's tooltip tells you which.

A file review doesn't start another PR overview, even with automatic reviews on. If the file evidence or models change on the same commit, the overview still shows its saved rating. Choose **Review again** on **Overview** when you want it to use the latest file reviews. Only a change to the PR's source commit marks the rating **Previous risk**.

[Adjust your review preferences](preferences.md) · [Guide contents](../../USERGUIDE.md)
