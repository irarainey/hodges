# Catch up after a push

Yesterday a failed save could clear the draft. Today you've pushed a fix to your branch, or a teammate has updated their PR. **Refresh** finds out what arrived; **Review** asks a model what it means.

## Find what's new

With [list refresh](preferences.md#workspace) on, Hodges checks the selected repository even when the window is in the background. New PRs appear, closed PRs drop off the list, and comments and approvals update. To check sooner, choose **Refresh PR** from a card's **…** menu or **Refresh all pull requests and selected branches** beside the repository picker. Refresh keeps your filters.

For branches you've added, Hodges checks the source commit and the shared comparison target without reloading unchanged diffs. The first check restores previously loaded cards without asking a model. After a source push, Hodges drops the outdated rating. With automatic reviews and **Review again when the latest commit changes** both on, it reviews the new comparison even if that branch isn't open. Turn either switch off to see **New commits** and choose when to review. If only the target moves, Hodges updates the comparison without starting a review.

If the PR you're reading has closed or merged, its detail pane closes. If it's still open, a new commit normally starts a review. If only the title or description changed on a reviewed PR, Hodges rechecks the wording instead. You can turn either off in [**Preferences → Review runs**](preferences.md#review-runs). New comments and approvals don't start reviews.

### Inspect a commit

On a branch, **Commits** shows the subject of each commit in the comparison. Select the commit ID to read the full message on the provider's website. To understand how those commits work together, read the branch **Overview**.

On a PR or MR, you can also choose **Review** on a commit row, or **Review again** if it already has a review. Each row shows the local date and time when the provider supplies it. **HEAD** marks the latest commit. Only its current review supplies the rating on the **Commits** tab.

Expand a PR commit's **Files in this commit** list to see which paths it changed without calling a model. If you do review the commit, **Hodges says…** explains its changes against its first parent, or against an empty tree for the first commit in the repository.

## Know what gets reviewed again

Reopening a current overview doesn't rerun its file reviews. A **branch** review belongs to one comparison. If either branch moves or you choose another target, review the new comparison rather than relying on the old explanation.

On a **GitHub or Azure DevOps PR**, Hodges can reuse a file review and its chat after a push if the diff, context and settings still match. A file that needed a second check for a serious finding is reviewed again: a caller or safeguard might have changed elsewhere. On a **GitLab MR**, each file review is tied to both commits being compared. A new push means a new file review even if the changed lines look the same.

Suppose today's push changes only the editor's timeout handler. Open the editor diff to inspect that fix, **Commits** to see what the latest commit did, or **Overview** to understand the whole PR. If automatic re-review is off, the saved overview stays available until you request a new one. Its [**Sources**](review-order.md#trace-a-change-to-its-files) still describe the earlier comparison. Hodges won't open a newer diff from those links, even if the filename hasn't changed.

## Ask for a fresh explanation

On a branch, PR or MR, use the toolbar to **Review all files again**. On a PR or MR, repeating a completed review of the same source commit starts fresh. After a push or an interrupted review, Hodges can still reuse matching results.

To avoid repeating the whole review, choose a narrower action:

| Where                                | What runs                                                                                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview** → **Rewrite overview**  | Uses matching file reviews without rerunning the files or description check. With no saved overview, the button says **Write overview**.             |
| **Description** tab (PR or MR only)  | With a current overview and matching file reviews, rechecks just the title and description. It doesn't change the saved overview or its risk rating. |
| A row in **Files**                   | Reviews only that file. You don't need to open the diff first.                                                                                       |
| A row in **Commits** (PR or MR only) | Reviews that commit against its first parent, not the whole request.                                                                                 |

An open file stays in place and shows progress. If you cancel its re-review or it fails, the last saved file review reappears. **Cancel review** stops the standalone file review, or the whole review if that's what started the work. The button's tooltip tells you which.

If a whole-branch review succeeds for some files and fails for another, **Files** can still show the last successful review for the failed file if its diff matches. That report isn't counted or used in the partial overview. Choose **Review again** on the file to retry it.

**On a branch**, a successful individual file review clears the old overview. Choose **Write overview** once the eligible files with complete diffs have reviews. Until you have a current overview, [**Create PR…** or **Create MR…**](pull-list.md#open-a-pull-or-merge-request) stays hidden.

**On a PR or MR**, reviewing one file leaves the saved overview in place, even with automatic reviews on. To include that result, choose **Rewrite overview**. Changing models or reviewing a file again doesn't mark the saved rating **Previous risk**. Only a different source commit does.

[Adjust your review preferences](preferences.md) · [Guide contents](../../USERGUIDE.md)
