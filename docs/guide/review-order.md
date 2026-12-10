# How a PR review runs

**Files first, then the description check, then the PR overview.** You can read each file review as it finishes. [Reviewing a single commit](updates.md#find-whats-new) is a separate step you start yourself.

File, commit and PR reviews group edits by what changes for the reader. A paragraph can explain one feature across many files; bullets help separate different features or workflows. When a feature has several changes worth distinguishing, they can appear one level below its bullet. Description checks can use the same structure to explain a verdict, not to list every file that supports it.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. An automatic review can reuse a file review when the evidence and settings still match. When a file needs a new review, Hodges asks about the changed lines, using the updated file for context when available. Code, configuration and documentation have different [scorecards](risk.md); images, PDFs and data formats such as CSV are skipped.

The number on **Files** normally tells you how many changed files the provider listed. While Hodges checks files, it shows progress instead, such as **3/8**. That means three checks finished, not three new reviews: a result can be reused, a diff can be unavailable or a review can fail. Open the tab to read each result as it arrives.

Before showing a line note about a serious problem, Hodges checks the claim again. A changed caller or test can supply evidence that the file alone doesn't show.

## 2. Description: does the wording match the files?

When you reopen a reviewed PR, the **Description** tab can show its saved verdict before the file list finishes loading. While Hodges checks the wording again, the tab shows a spinner instead of a verdict. The new verdict appears as soon as the check finishes; it doesn't wait for the overview.

During a whole-PR review, **Hodges says…** on that tab distinguishes waiting for file reviews from checking the wording. The check compares the title and description with the available file summaries, not the raw diffs. On a large PR, only some summaries may fit.

| Verdict        | What it means                                                                                |
| -------------- | -------------------------------------------------------------------------------------------- |
| **Clear**      | The title and description together describe the main change accurately.                      |
| **Good**       | The description is accurate and adds useful detail, such as who is affected.                 |
| **Misleading** | The wording or a missing detail could give the reader the wrong impression.                  |
| **Incorrect**  | The reviewed files contradict a central claim. Missing evidence alone isn't a contradiction. |

Hodges skips the check if the description is empty or no file was reviewed. A failed check doesn't prevent an overview. Older saved verdicts may have no explanation; reopening them doesn't run the check just to add one. To check edited wording without rerunning the files, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

## 3. Overview: how do the edits work together?

Hodges uses the file explanations and diffs to write the **Overview**. It explains how the changes work together rather than averaging the file ratings.

If a **Good** description helps explain the change, Hodges works the detail into the overview in its own words. If the wording could give the wrong impression, **Description** explains why. The risk rating comes from the files, not the wording.

If the full diffs don't fit in one request, Hodges uses summaries and findings. It can still include short excerpts for [walkthrough steps](first-review.md#walk-through-this-change). Unlike the description check, the overview must account for **every completed file review**. When even the summaries won't fit, the primary model reads them in groups. If a group fails, you see an error rather than an overview that silently leaves out files.

A new API, its callers and its tests can share one explanation, even if they were reviewed in different groups. If adopting that API requires a migration, the overview can mention it in the same point. An unrelated change to how operators restore backups still deserves its own explanation. The [review length](preferences.md#review-style) controls the depth of these explanations, not which high-level changes count.

The coverage note tells you how many files were reviewed and whether any reviews failed, diffs were missing or the provider's list was incomplete. To repeat just the overview, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

**On GitLab**, Hodges needs a complete list of files and commits before it starts a whole-MR review. For example, GitLab may report `1000+` changed files without identifying them all. If GitLab leaves out a file's diff, Hodges tries to compare the old and new versions in the connected project. If the list is incomplete or an eligible file still has no reviewable diff, you won't get a new overall rating. You can still open listed files and read their individual reviews when available.

## How long will Hodges wait?

Each model assessment gets one initial attempt and up to three retries. Asking the model to correct an unreadable answer uses one of those retries. The table shows how long each attempt can take, not how long the whole PR will take: one [large file](first-review.md#when-a-file-is-reviewed-in-blocks) may need several assessments.

| Request                       | First attempt                                    | Later attempts                   |
| ----------------------------- | ------------------------------------------------ | -------------------------------- |
| Single-model assessment       | 45 seconds                                       | 90 seconds, 3 minutes, 6 minutes |
| Rubberduck assessment         | 1 minute                                         | 2, 4 and 8 minutes               |
| Chat reply                    | 1 minute                                         | 2, 4 and 4 minutes               |
| Connection test or model list | 15 seconds for the test; 10 seconds for the list | Twice as long on each retry      |

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)
