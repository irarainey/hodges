# How a PR review runs

**Files first, then the PR overview, then the description check.** You can read completed file reviews while the rest of the PR review runs. Reviewing the latest commit separately is a manual action, not part of this sequence.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. An automatic review can reuse a file review when the evidence and settings still match. When a file needs a new review, Hodges asks about the changed lines, using the updated file for context when available. Code, configuration and documentation have different [scorecards](risk.md); images, PDFs and data formats such as CSV are skipped.

The counter on the **Files** tab shows how many files Hodges has checked. Open the tab to read results as they finish, not necessarily in the order the files are listed. “Checked” doesn't mean a new model call for every file: a result can be reused or a diff can be unavailable. If a review finds a potentially serious problem, Hodges checks the claim again, using nearby evidence such as a changed caller or test when available, before showing a line note.

A single-model assessment starts with 45 seconds; a Rubberduck assessment starts with 1 minute. If an attempt fails and Hodges retries, it pauses briefly, then doubles the time allowed. The fourth and final attempt gets up to 6 minutes for one model or 8 minutes for Rubberduck. A request to correct an unreadable response counts as a retry. Each new assessment starts again at the shorter limit.

These are **not deadlines for the whole file**: a [large diff](first-review.md#when-a-file-is-reviewed-in-blocks) needs several assessments and a final explanation. Even a small diff may need a second pass to check a finding.

## 2. Overview: how do the edits work together?

After the files have been checked, Hodges uses their explanations and diffs to write the **Overview**. This isn't an average of the file ratings. One file might report a save timeout; a change in another determines whether the editor keeps the draft. The PR explanation connects those two effects.

To repeat just one stage instead of the full review, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

If the diffs are too large, the overview uses the file summaries and findings instead. It keeps all the full summaries when they fit. Otherwise it uses shorter entries, prioritising serious findings and representative changes, rather than asking a model to repeatedly summarise summaries. The coverage below the overview says how many files were reviewed, reused, missing or left out.

## 3. After the overview: does the description match?

Open **Description**, just after **Files**, to read the PR description and see whether the title and description match the reviewed changes. If there's no description, Hodges skips this check. A missing verdict doesn't invalidate the risk review.

With a current overview based on reviewed files, **Review again** in the description panel checks just the wording. **Cancel review** stops the check without discarding the overview. By default, opening or refreshing that PR rechecks an edited title or description even on the same commit. You can [turn automatic rechecks off](preferences.md#choose-when-to-spend-a-model-call) or retry a failed check manually.

**To review only the latest commit**, follow [the head commit review steps](updates.md#find-whats-new). The commit row shows when the review is waiting, loading changes, checking files or writing the summary.

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)
