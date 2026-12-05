# How a PR review runs

**Files first, then the description check, then the PR overview.** You can read completed file reviews while the rest of the PR review runs. Reviewing an individual commit is a manual action, not part of this sequence.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. An automatic review can reuse a file review when the evidence and settings still match. When a file needs a new review, Hodges asks about the changed lines, using the updated file for context when available. Code, configuration and documentation have different [scorecards](risk.md); images, PDFs and data formats such as CSV are skipped.

The counter on the **Files** tab shows how many files Hodges has checked. Open the tab to read results as they finish, not necessarily in the order the files are listed. “Checked” doesn't mean a new model call for every file: a result can be reused or a diff can be unavailable. If a review finds a potentially serious problem, Hodges checks the claim again, using nearby evidence such as a changed caller or test when available, before showing a line note.

## 2. Description: does the wording match the files?

If the PR has a description and at least one reviewed file, Hodges compares the author's wording with the file summaries. On a large PR, only some summaries may fit in this check. Open **Description** to see the verdict. If there's no description or the check fails, Hodges can still write the overview from the files.

With a current overview, **Review again** on the **Description** tab checks just the wording. By default, opening or refreshing a PR after the author edits the title or description does this for you. The verdict and mismatch warning can change; the saved overview and rating don't. To use the new context, choose **Review again** on **Overview**. You can [turn automatic rechecks off](preferences.md#review-runs).

## 3. Overview: how do the edits work together?

Hodges uses the file explanations and diffs to write the **Overview**. This isn't an average of the file ratings. One file might report a save timeout; a change in another determines whether the editor keeps the draft. The PR explanation connects those two effects.

If a **Good** description helps explain the change, Hodges works the detail into the overview in its own words. It doesn't repeat the description or add a section about it. If the wording could give the wrong impression, a short note beneath the overview points out the difference. The risk rating comes from the files, not the wording.

If the diffs don't fit in one request, Hodges uses file summaries and findings instead. Unlike the description check, the overview must account for **every completed file review**. When even the summaries won't fit, the primary model reads them in groups. Hodges checks that each review contributed before combining the results. If a group fails, you see an error rather than an overview that leaves it out.

The groups don't dictate what you have to read. A new API, its callers and its tests can share one paragraph, even if they were reviewed in different groups. The [overview word limit](preferences.md#review-style) grows with the change, not with the number of groups.

The coverage note tells you how many files were reviewed and whether any reviews failed, diffs were missing or the provider's list was incomplete. To repeat just the overview, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

**On GitLab.com**, Hodges needs a complete list of files and commits before it starts a whole-MR review. For example, GitLab may report `1000+` changed files without identifying them all. If GitLab leaves out a file's diff, Hodges tries to compare the old and new versions in the connected project. If the list is incomplete or an eligible file still has no reviewable diff, you won't get a new overall rating. You can still open listed files and read their individual reviews when available.

To see what one commit changed, [review it from the **Commits** tab](updates.md#find-whats-new).

## How long will Hodges wait?

Each model assessment gets one initial attempt and up to three retries. Asking the model to correct an unreadable answer uses one of those retries. The table shows how long each attempt can take, not how long the whole PR will take: one [large file](first-review.md#when-a-file-is-reviewed-in-blocks) may need several assessments.

| Request                       | First attempt                                    | Later attempts                   |
| ----------------------------- | ------------------------------------------------ | -------------------------------- |
| Single-model assessment       | 45 seconds                                       | 90 seconds, 3 minutes, 6 minutes |
| Rubberduck assessment         | 1 minute                                         | 2, 4 and 8 minutes               |
| Chat reply                    | 1 minute                                         | 2, 4 and 4 minutes               |
| Connection test or model list | 15 seconds for the test; 10 seconds for the list | Twice as long on each retry      |

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)
