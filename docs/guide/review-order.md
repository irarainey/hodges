# How a PR review runs

**Files first, then the PR overview. Once the overview is ready, the latest-commit review and the description check can run alongside each other.** You don't need to wait for everything to finish or keep a particular tab open. Each result answers a different question.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. For each eligible file, it reuses a completed review if the evidence and settings still match. Otherwise, it asks about the changed lines, using the updated file for context when available. It reviews code, configuration and documentation against different [scorecards](risk.md); it skips images, data files and PDFs.

The counter on the **Files** tab shows how many files Hodges has checked. Open the tab to read results as they finish, not necessarily in the order the files are listed. “Checked” doesn't mean a new model call for every file: a result can be reused or a diff can be unavailable. If a review finds a potentially serious problem, Hodges checks the claim again, using nearby evidence such as a changed caller or test when available, before showing a line note.

## 2. Overview: how do the edits work together?

After the files have been checked, Hodges uses their explanations and diffs to write the **Overview**. This isn't an average of the file ratings. One file might report a save timeout; a change in another determines whether the editor keeps the draft. The PR explanation connects those two effects.

If a PR is too large for all the diffs to fit, Hodges uses selected summaries and findings instead. The coverage below the overview says what was reviewed, reused, missing or left out. A file review can still be worth reading even if the overview didn't include it.

## 3. After the overview: two separate questions

- **Latest commit: what did this commit change?** Open **Commits** to read the head commit's changes relative to its parent, even if several commits were pushed together. Hodges doesn't review every historical commit in turn. This step is on by default; turn off **Review the head commit after a PR review** to request it manually.
- **Description: does the wording match the change?** In **Overview**, look beside the description for the result of checking the PR title and description against the reviewed changes. If there's no description, Hodges skips this check. A missing verdict doesn't invalidate the risk review.

Neither check needs the other one's answer. When they overlap, the review card says **Hodges is reviewing the latest commit and checking the PR title and description.** Once the PR overview appears, any remaining commit review is shown in the **Hodges says…** header. You can read the explanation and risk counts without waiting for it.

If the overview was saved but the description check was interrupted, reopening the PR with automatic reviews on resumes just that check. If it failed or timed out, choose **Review again** for a fresh review. If the PR or review settings changed, a note explains why the previous verdict no longer applies.

A single-model assessment has up to three minutes per attempt; a Rubberduck assessment has up to four. Each model gets at most three retries per assessment, including any request to correct an unreadable response.

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)
