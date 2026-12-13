# Catch up after a push

Yesterday you understood how the editor handles a failed save. Today the author says they've fixed it. You probably want to see the fix, not read yesterday's explanation again. **Refresh** finds out what arrived; **Review** asks a model what it means.

## Find what's new

With [list refresh](preferences.md#workspace) on, Hodges checks the selected repository even when the window is in the background. New PRs appear, closed PRs drop off the list, and comments and approvals update. To check sooner, choose **Refresh PR** from a card's **…** menu or **Refresh all pull requests and selected branches** beside the repository picker. Refresh keeps your filters.

For branches you've added to the list, Hodges checks the latest commit without loading every diff. The first check establishes a baseline. If a later check finds a different commit, Hodges drops the outdated rating. With automatic reviews and **Review again when the latest commit changes** both on, it reviews the new comparison even if that branch isn't open. Turn either switch off to see **New commits** and choose when to review.

If the PR you're reading has closed or merged, its detail pane closes. If it's still open, a new commit normally starts a review. If only the title or description changed on a reviewed PR, Hodges rechecks the wording instead. You can turn either off in [**Preferences → Review runs**](preferences.md#review-runs). New comments and approvals don't start reviews.

Open **Commits** and choose **Review** on any commit row, or **Review again** if that commit already has a review. Each row shows the commit date and time in your local time zone when the provider supplies it. **HEAD** beside the short commit ID marks the latest commit. Only its current review supplies the rating on the **Commits** tab; reviewing an older commit won't change it.

Select the short commit ID to open it on the repository website, or use the arrow to expand the commit in Hodges. **Files in this commit** shows the saved file count or loads it automatically, even while the file list is collapsed. Expand the list to see the paths the provider reported. The panel warns if files may be missing. No review runs.

A **Hodges says…** panel appears only if there's a review to show. The review compares the commit with its first parent, or with an empty tree if it's the repository's first commit. To see the effect of several commits together, use the PR **Overview**.

## Know what gets reviewed again

Reopening a current overview doesn't rerun its file reviews. After a push to GitHub or Azure DevOps, Hodges can reuse a file review and its chat if the diff, context and settings still match. A file that needed a second check for a serious finding is reviewed again: a caller or safeguard might have changed elsewhere.

On GitLab, each file review is tied to both commits being compared. A new push means a new file review even if the changed lines look the same. The overview shows how many reviews were reused; notes stay with the diff they describe.

Suppose today's push changes only the editor's timeout handler. Open the editor diff to inspect that fix, **Commits** to see what the latest commit did, or **Overview** to understand the whole PR. If automatic re-review is off, the saved overview stays available until you request a new one.

## Ask for a fresh explanation

In the PR list, the card's **…** menu says **Review** until the PR has a completed overview. After that it says **Review all files again**, even if the overview is out of date.

Choose the action that matches what you want to update:

| Where                                        | What runs                                                                                                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Review all files again** in the PR toolbar | Repeats a completed whole review on the same commit: files first, then the description check if applicable, then the overview.                                                            |
| **Description** tab, under **Hodges says…**  | With a current overview and matching file reviews, rechecks just the title and description. It doesn't change the saved overview or its risk rating.                                      |
| **Rewrite overview** on the **Overview** tab | Rewrites only the overview, using matching file reviews. It can reuse a useful detail from a current **Good** description check. If a file review is missing, use the PR toolbar instead. |
| A row in **Files**                           | Reviews only that file. You don't need to open the diff first.                                                                                                                            |
| A row in **Commits**                         | Reviews that commit against its first parent, not the whole PR.                                                                                                                           |

An open file stays in place and shows progress. If you cancel its re-review or it fails, the last saved file review reappears. **Cancel review** stops a standalone file review, or the whole PR if that's what started the work. The button's tooltip tells you which.

A file review doesn't start another PR overview, even with automatic reviews on. If the file evidence or models change on the same commit, the overview still shows its saved rating. Choose **Rewrite overview** when you want it to use the latest file reviews. Only a change to the PR's source commit marks the rating **Previous risk**.

[Adjust your review preferences](preferences.md) · [Guide contents](../../USERGUIDE.md)
