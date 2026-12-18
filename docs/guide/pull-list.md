# Choose a branch or pull request

Select a connected repository in the sidebar. **Branches** shows the branches you follow. **Pull requests** (**Merge requests** on GitLab) lists the repository's open requests automatically.

## Choose which lists to show

Open **View → Panels**. A checkmark means the list is visible; select its name to hide or show it. If you hide both lists, the repository selector stays visible. Use the same submenu to bring either list back. If **Panels** is disabled, choose **View → Show sidebar** first. Hiding a list doesn't close or cancel a review.

One visible list fills the space below the repository selector. When both are visible, drag the divider up or down, or focus it with **Tab** and use the **Up** and **Down** arrow keys. Hodges remembers your list choices and divider position on this device; showing both lists again restores the split.

## Understand a branch before opening a PR or MR

1. Push your branch to the connected repository. Hodges reads what is on GitHub.com, GitLab.com or Azure DevOps Services; it can't read your working tree or commits you haven't pushed.
2. Select **+** beside **Branches**. Type any part of the branch name to filter the list, choose a branch from the results, then select **Add**. Adding the card starts tracking the branch; it doesn't call a model. If you only want to browse diffs, turn off [automatic reviews](preferences.md#review-runs) before opening the card.
3. Open the card. **Files** shows what your branch changed since it last shared a commit with the target branch. Changes made only on the target aren't shown as deletions. The target starts as the repository's default; choose a different one in [Preferences → Repos](preferences.md#repos).
4. Read the **Overview** or choose **Review all files** if you're reviewing manually. Expand a heading marked [**Sources**](review-order.md#trace-a-change-to-its-files) or go straight to **Files** to inspect a diff. Use **Ask Hodges** on the overview or a reviewed file, or **Explain these lines** on a selection.

Choose **Review** or **Review again** from a card's **…** menu to run a review without leaving what you're reading. The branch card shows progress and lets you cancel. When you reopen Hodges, previously loaded branch cards recover their counts and saved rating after Hodges checks the comparison; this does not start a review. **Refresh branch** checks one card. **Remove from list** doesn't delete the branch.

**Commits** lists up to 100 commits and **Files** lists up to 300 files. Hodges flags incomplete lists. If either branch moves during review, refresh the comparison. A branch has no request description, posted comments or approvals. [Individual commit reviews](updates.md#inspect-a-commit) are available on PRs and MRs, not standalone branches.

If a large branch leaves no room for a file's preview, choose **Review** on that file. Hodges reads its diff separately. Once the other eligible files with complete diffs have reviews, choose [**Write overview**](updates.md#ask-for-a-fresh-explanation) to include the result. A [verified rename](review-order.md#1-files-what-changed-here) can be reviewed even without changed lines.

GitLab sends branch comparisons in a single response. If it exceeds 8 MiB, Hodges stops without assigning a rating. Choose a closer target in **Preferences → Repos** if that matches what you want to review, or review the MR instead.

### Open a pull or merge request

Choose **Create PR…** (**Create MR…** on GitLab) in the branch toolbar. The button appears when the branch has changes, the overview is current, no review is running and the full list of open requests shows none from this branch in this repository. Filters don't affect the check.

If someone has opened or closed a request, choose **Refresh all pull requests and selected branches** (**Refresh all merge requests and selected branches** on GitLab) beside the repository picker. **Refresh branch** doesn't update the request list.

When you choose **Create PR…** or **Create MR…**, a spinner appears while your primary model turns the overview into a title and one to three short bullet points. Hodges opens the provider's form with the source and target branches selected. GitHub and GitLab prefill the title and description. Hodges passes both to Azure DevOps too, but its form may ignore the description.

The link includes the generated text, not the full overview, and may remain in browser history. Check the branches, title and description, then edit and submit the request on the provider's website under your own sign-in. Hodges stays read-only.

## Find a pull request

Select a PR title to open it, or use the card's **…** menu to refresh, review or cancel. You can open a PR as soon as its title appears. Counts and ratings load afterwards. Filtering by approval or risk waits for those checks.

For GitLab, use the project's MR number (for example `!42` or `42`) in the number filter. `#42` identifies a GitLab issue, not an MR.

## Filter or sort the list

In the open requests list, choose **Filter**, select a field and value, then choose **Add filter**. For example, an author tag and a draft tag show only that author's drafts. Two author tags match either author. PR numbers match exactly; titles match part of the text and ignore case.

**My approval → Approved** means the account behind the repository connection approved the PR. That may not be your personal account, especially with a [GitLab project token](repository-access.md#gitlab). **Unapproved** includes PRs where Hodges couldn't confirm your vote. **Risk status** uses the [overview rating](risk.md), not the verdict on the description. Add both **Risky** and **Dangerous** to see either.

The number on **Filter** shows how many tags are active, even when **Sort** is open. The tags stay visible. Remove one or choose **Clear filters** to widen the list without closing the PR you're reading.

In **Sort**, choose a field and direction, then choose **Apply sort**. **Time open → Newest first** is the default. Choose **Oldest first** for the longest-waiting PR, or **Last updated → Most recent first** for recent activity. If the provider doesn't give an update time, Hodges uses the latest source commit's time. You can also sort by **Risk**, **Author** or **Approvals**. Unknown dates, ratings and counts come last in either direction.

Filters and sorting apply across all pages. Use the arrows below the list if more than 30 PRs match. Each repository remembers its own filters and order. The [timestamp you display](preferences.md#workspace) doesn't change that order.

## Read a PR card

| Indicator               | What it tells you                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Branches and arrows     | The PR merges the source branch into the target. **↑** and **↓** count commits ahead and behind. Being behind doesn't necessarily mean there's a conflict; a warning triangle marks a conflict reported by the provider. |
| File count              | Includes deleted files and files excluded from model review. A dash means unknown, `0` means none and `12+` means at least 12.                                                                                           |
| Approval tick           | Counts confirmed approvals. A person with a check mark means your vote is included; the open PR also says **You**. No tick means no confirmed approvals, not necessarily that nobody approved.                           |
| Speech bubble or pencil | A bubble means there are comments; it shows the count when known. A shaded pencil marks a draft.                                                                                                                         |
| Overview risk           | The saved rating for the change. **Previous risk** means the reviewed commit differs from the current head. **Partially reviewed** means some files have results but there is no completed overview for this review.     |

The PR card counts comments across the whole request. The **Comments** tab counts only general discussion, and each file counts only comments Hodges can match to it. An older diff thread can count on the card without appearing in either place. See [where to read each kind of comment](first-review.md#read-user-comments).

If the comment count goes up on a PR authored by the connected repository account, its bubble pulses briefly (a steady outline with reduced motion). If you're reading that PR, its badge also says **New**. Otherwise, select the PR number in the status bar to open it, even if a filter hides its card.

[Understand your first change](first-review.md) · [Guide contents](../../USERGUIDE.md)
