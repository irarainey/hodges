# How a PR review runs

**Files first, then the PR overview. Once the overview is ready, the latest-commit review and the description check can run alongside each other.** You don't need to wait for everything to finish or keep a particular tab open. Each result answers a different question.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. For each eligible file, it reuses a completed review if the evidence and settings still match. Otherwise, it asks about the changed lines, using the updated file for context when available. It reviews code, configuration and documentation against different [scorecards](risk.md); it skips images, data files and PDFs.

Open **Files** while **Files checked** is counting up. Results appear as they finish, not necessarily in the order the files are listed. “Checked” doesn't mean a new model call for every file: a result can be reused or a diff can be unavailable. If a review finds a potentially serious problem, Hodges checks the claim again, using nearby evidence such as a changed caller or test when available, before showing a line note.

## 2. Overview: how do the edits work together?

After the files have been checked, Hodges uses their explanations and diffs to write the **Overview**. This isn't an average of the file ratings. One file might report a save timeout; a change in another determines whether the editor keeps the draft. The PR explanation connects those two effects.

If a PR is too large for all the diffs to fit, Hodges uses selected summaries and findings instead. The coverage below the overview says what was reviewed, reused, missing or left out. A file review can still be worth reading even if the overview didn't include it.

## 3. After the overview: two separate questions

| Result            | What it checks                                                                                                                                                                                                               | When to read it                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Latest commit** | The changes in the head commit compared with its parent, not the whole PR. Hodges considers the files changed in that comparison and then explains the commit as a whole. It doesn't review every historical commit in turn. | Open **Commits** if you've read the PR before and want to understand the last update. This runs by default; turn off **Review the head commit after a PR review** to request it only when needed. |
| **Description**   | The PR title and description against the completed overview and changed-file evidence. The badge describes the accuracy of the wording, not the risk of the change.                                                          | Look beside the description if you want to check the author's promise. With a blank description there's no badge; if the check is unavailable, you can still read the completed risk review.      |

Neither check needs the other one's answer. With review capacity available, the commit can start while the description is still being checked. With a limit of one, work waits its turn. A pending badge doesn't mean that the overview is unfinished.

Each single-model review attempt has up to three minutes; each Rubberduck attempt has up to four minutes. For each assessment, a model gets one initial attempt and at most three retries. Asking the model to correct an unreadable response counts as a retry. If the overview was saved but the description check was interrupted, reopening the PR with automatic reviews on resumes just that check. The overview stays readable, and the files aren't reviewed again. If the check failed or timed out, choose **Review again** to retry. If the PR or review settings have changed, a note explains why the previous check no longer applies.

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)
