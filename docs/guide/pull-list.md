# Find a pull request

Choose a repository to see its open PRs. Select a title to read the PR, or use the card's **…** menu to refresh, review or cancel without opening it.

You can open a PR as soon as its title appears. Counts and ratings load afterwards. If you filter by approval or risk, the list waits for those checks before showing matching cards.

For GitLab, the list is **Merge requests**. Use the project's MR number (for example `!42` or `42`) in the number filter. `#42` identifies a GitLab issue, not an MR.

## Understand a branch before opening a PR or MR

In a connected GitHub, GitLab.com or Azure DevOps Services repository, select **+** beside **Branches**, choose a branch from the dropdown, then select **Add**. The picker closes and the branch appears as a card. Select **+** again to add another branch. To update a card's file and commit counts without opening it, choose **Refresh branch** from its **…** menu. The same menu lets you **Review** the branch or **Review again** after a completed overview. **Remove from list** stops following the branch without deleting it from the repository.

Select a branch to see the files and commits it would introduce in a PR targeting the **default branch for branch reviews**. Hodges starts with the provider's default, which might be `trunk` or `develop` rather than `main`. You can change the target in [Preferences → Repos](preferences.md#repos). Hodges uses the two branches' common ancestor, so changes made only on the target don't appear as things your branch removed. Local, unpushed changes aren't visible.

Opening a selected branch follows your [automatic review settings](preferences.md#review-runs), just like opening a PR. Adding a branch sets a baseline without calling a model. Later [repository refreshes](updates.md#find-whats-new) can review new commits on any branch you've added, even if its card isn't open. **Turn automatic reviews off if you only want to browse.** Use **Contents: Read-only** on GitHub, **read_api** on GitLab or **Code: Read** on Azure DevOps. No write permission is needed.

Choose **Review all files** to start manually. In **Files**, expand a row to read its explanation and diff as soon as its review finishes. Hodges writes the **Overview** after the files have been checked. **Rewrite overview** reuses the saved file reviews for that comparison; **Review all files again** reassesses the files. You can also review a single file without running the whole branch.

Use **Ask Hodges** on the overview or a file review, or **Explain these lines** in a text diff. **Conversations** reopens discussions for this branch only. They're private to your Hodges workspace, not comments posted to the repository. See [Ask Hodges about a change](questions.md).

Hodges displays up to 300 files and 100 branch commits. A provider limit or timeout can shorten the list. Hodges marks incomplete lists and doesn't rate files without a complete text diff. If either branch moves during a review, refresh the comparison before reviewing the new revision. There's no PR description, posted discussion or approval state for a branch.

## Filter or sort the list

Open **Filter** below the repository selector, choose a field and value, then choose **Add filter**. For example, an author tag and a draft tag show only that author's drafts. Two author tags match either author. PR numbers match exactly; titles match part of the text and ignore case.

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

[Understand your first PR](first-review.md) · [Guide contents](../../USERGUIDE.md)
