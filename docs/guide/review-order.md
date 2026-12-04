# How a PR review runs

**Files first, then the description check, then the PR overview.** You can read completed file reviews while the rest of the PR review runs. Reviewing an individual commit is a manual action, not part of this sequence.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. An automatic review can reuse a file review when the evidence and settings still match. When a file needs a new review, Hodges asks about the changed lines, using the updated file for context when available. Code, configuration and documentation have different [scorecards](risk.md); images, PDFs and data formats such as CSV are skipped.

The counter on the **Files** tab shows how many files Hodges has checked. Open the tab to read results as they finish, not necessarily in the order the files are listed. “Checked” doesn't mean a new model call for every file: a result can be reused or a diff can be unavailable. If a review finds a potentially serious problem, Hodges checks the claim again, using nearby evidence such as a changed caller or test when available, before showing a line note.

## 2. Description: does the wording match the files?

If the PR has a description, Hodges compares it and the title with the reviewed files. Open **Description** to read the author's wording and see the verdict. An empty description skips this step. If the check fails, the file-based overview still runs.

Once the overview is ready, **Review again** on the **Description** tab checks just the wording. Opening or refreshing a PR with an edited title or description normally does this for you. This updates the verdict and any mismatch warning, not the saved overview or its rating. To use newly checked context in the explanation, choose **Review again** on the **Overview** tab. You can [turn automatic rechecks off](preferences.md#choose-when-to-spend-a-model-call).

## 3. Overview: how do the edits work together?

Hodges uses the file explanations and diffs to write the **Overview**. This isn't an average of the file ratings. One file might report a save timeout; a change in another determines whether the editor keeps the draft. The PR explanation connects those two effects.

If a **Good** description helps explain the change, Hodges works the detail into the overview in its own words. It doesn't repeat the description or add a section about it. If the wording could give the wrong impression, a short note beneath the overview points out the difference. The risk rating comes from the files, not the wording.

If the diffs don't fit, Hodges uses the file summaries and findings instead. If those still don't fit, it shortens them and gives priority to serious findings and examples from the changed folders. The coverage note tells you what was reviewed, reused or left out. To repeat just one stage, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

**To review one commit**, follow [the commit review steps](updates.md#find-whats-new). Its row shows when the review is waiting, loading changes, checking files or writing the summary.

## How long will Hodges wait?

If a model times out or has a temporary failure, Hodges can retry up to three times. Asking for an unreadable response to be corrected uses one of those retries. These are limits for one attempt, not the whole review: a [large diff](first-review.md#when-a-file-is-reviewed-in-blocks) may need several assessments and a final explanation.

| Request                       | First attempt                                    | Later attempts                   |
| ----------------------------- | ------------------------------------------------ | -------------------------------- |
| Single-model assessment       | 45 seconds                                       | 90 seconds, 3 minutes, 6 minutes |
| Rubberduck assessment         | 1 minute                                         | 2, 4 and 8 minutes               |
| Chat reply                    | 1 minute                                         | 2, 4 and 4 minutes               |
| Connection test or model list | 15 seconds for the test; 10 seconds for the list | Twice as long on each retry      |

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)
