# Catch up after a push

Yesterday you understood how the editor handles a failed save. Today the author says they've fixed it. You probably want to see the fix, not read yesterday's explanation again. **Refresh** finds out what arrived; **Review** asks a model what it means.

## Find what's new

With [list refresh](preferences.md#workspace) on, Hodges checks the selected repository even when the window is in the background. New PRs appear, closed PRs drop off the list, and comments and approvals update. To check sooner, choose **Refresh PR** from a card's **…** menu or **Refresh all pull requests** beside the repository picker. Refresh keeps your filters.

If the PR you're reading has closed or merged, its detail pane closes. If it's still open, a new commit normally starts a review. If only the title or description changed on a reviewed PR, Hodges rechecks the wording instead. You can turn either off in [**Preferences → Review runs**](preferences.md#review-runs). New comments and approvals don't start reviews.

Open **Commits** and choose **Review** on any commit row, or **Review again** if that commit already has a review. Each row shows the commit date and time in your local time zone when the provider supplies it. **HEAD** beside the short commit ID marks the latest commit. Only its current review supplies the rating on the **Commits** tab; reviewing an older commit won't change it.

Expand a commit to read its message. A **Hodges says…** panel appears only if there's a review to show. The review compares the commit with its first parent, or with an empty tree if it's the repository's first commit. To see the effect of several commits together, use the PR **Overview**.

## Know what gets reviewed again

Reopening a current overview doesn't rerun its file reviews. After a push to GitHub or Azure DevOps, Hodges can reuse a file review and its chat if the diff, context and settings still match. A file that needed a second check for a serious finding is reviewed again: a caller or safeguard might have changed elsewhere.

On GitLab.com, each file review is tied to both commits being compared. A new push means a new file review even if the changed lines look the same. The overview shows how many reviews were reused; notes stay with the diff they describe.

Suppose today's push changes only the editor's timeout handler. Open the editor diff to inspect that fix, **Commits** to see what the latest commit did, or **Overview** to understand the whole PR. If automatic re-review is off, the saved overview stays available until you request a new one.

## Ask for a fresh explanation

To repeat a completed review on the same commit, choose **Review again** in the PR toolbar beside **Conversations**. Hodges reviews the files again, checks the description if present, then writes a new overview. **Review again** inside the **Overview** panel rewrites only the overview, using saved file reviews that still match the changes and settings. If a needed review is missing, use the whole-review button in the toolbar.

To reconsider one file, choose **Review again** on its row in **Files**. You don't need to open the diff first. If it's already open, it stays in place and shows progress. If you cancel the file re-review or it fails, the last saved file review reappears. **Cancel review** stops just that file for a standalone review, or the whole PR if that's what started the work. The button's tooltip tells you which.

A file review doesn't start another PR overview, even with automatic reviews on. If the file evidence or models change on the same commit, the overview still shows its saved rating. Choose **Review again** on **Overview** when you want it to use the latest file reviews. Only a change to the PR's source commit marks the rating **Previous risk**.

[Adjust your review preferences](preferences.md) · [Guide contents](../../USERGUIDE.md)
