# How a PR review runs

**Files first, then the description check, then the PR overview.** You can read each file review as it finishes. [Reviewing a single commit](updates.md#find-whats-new) is a separate step you start yourself.

File, commit and PR reviews group edits by what changes for the reader. A paragraph can explain one feature across many files; bullets help separate different features or workflows. When a feature has several changes worth distinguishing, they can appear one level below its bullet. Description checks can use the same structure to explain a verdict, not to list every file that supports it.

Explanations aim to show the relevant difference and its consequence, not just name the implementation: "Failed saves used to clear the draft; they now keep it so you can retry." A new feature doesn't need an invented "before". A specific unknown belongs beside the claim it limits, such as whether autosave uses the changed handler. Seeing a test assertion isn't evidence that it ran or passed.

## 1. Files: what changed here?

Hodges looks at the changed files for this version of the PR. An automatic review can reuse a file review when the evidence and settings still match. When a file needs a new review, Hodges asks about the changed lines, using the updated file for context when available. Code, configuration and documentation have different [scorecards](risk.md); images, PDFs and data formats such as CSV are skipped.

The number on **Files** normally tells you how many changed files the provider listed. While Hodges checks files, it shows progress instead, such as **3/8**. That means three checks finished, not three new reviews: a result can be reused, a diff can be unavailable or a review can fail. The overview shows how many file reviews were reused and how many were written this run. Open **Files** to read each result as it arrives.

Beside the first file group, choose **Exactly** or **At least**, pick a risk level, then select **Filter**. For example, **At least** **Medium** shows Medium, Risky and Dangerous files. With **Exactly**, you can also choose **Not rated** for reviews without a rating, **Not reviewed** for files without a displayed review, or **All files** to clear the filter. Hodges remembers the applied filter for this PR only. Filtering doesn't skip files during review or change the overview.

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

Hodges uses the file explanations and diffs to write the **Overview**. When there are multiple meaningful changes, the opening paragraph gives only the count: “There are three main changes implemented in this PR.” The breakdown below explains each change, most important first. A single-change overview opens directly with its effect. A new recovery workflow comes before routine configuration cleanup, even if the cleanup touches more files. But if a single setting turns off recovery for everyone, that setting can come first. The order is not a ranking of file risk scores.

Once a complete overview is saved, a rerun of the same verified source and target comparison with the same file list keeps its change count. The explanations and ratings are still reassessed. A new comparison can have a different count; an incomplete review doesn't establish or replace the saved count. Clearing saved review data clears it too.

When an overview identifies multiple changes, each gets a descriptive subheading after the opening count, even in a short review. **Failed jobs resume at their last checkpoint** tells you where to look for recovery behaviour. Bullets beneath it explain how recovery works, what users can do, and where it stops. A simple change can stay a paragraph, even if it spans many files.

If a **Good** description helps explain the change, Hodges works the detail into the overview in its own words. If the wording could give the wrong impression, **Description** explains why. The risk rating comes from the files, not the wording.

If the full diffs don't fit in one request, Hodges uses summaries and findings. Unlike the description check, the overview must account for **every completed file review**. When even the summaries won't fit, the primary model reads them in groups. The overview shows how many groups are ready before the final explanation is written. Those are groups of file reviews, not a count of distinct changes. If a group fails, you see an error rather than an overview that silently leaves out files.

Once all groups are ready, Hodges prepares the final overview. **Writing the final PR overview** means the model has started that step. The timer shows elapsed time, not an estimate of time remaining.

A new API, its callers and its tests can share one explanation, even if they were reviewed in different groups. If adopting that API requires a migration, the overview can mention it in the same point. An unrelated change to how operators restore backups still deserves its own explanation. The [review length](preferences.md#review-style) controls the depth of these explanations, not which high-level changes count.

The coverage note tells you how many files were reviewed and whether any reviews failed, diffs were missing or the provider's list was incomplete. To repeat just the overview, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

The overview explains each distinct serious failure at task level: who is affected, when and what can go wrong. The [file note](risk.md#find-the-reason-behind-a-rating) gives its precise cause at the changed line and still makes sense when copied on its own. Related reports of the same failure needn't become several warnings; different failure modes must remain visible.

**On GitLab**, Hodges needs a complete list of files and commits before it starts a whole-MR review. For example, GitLab may report `1000+` changed files without identifying them all. If GitLab leaves out a file's diff, Hodges tries to compare the old and new versions in the connected project. If the list is incomplete or an eligible file still has no reviewable diff, you won't get a new overall rating. You can still open listed files and read their individual reviews when available.

## How long will Hodges wait?

Each model assessment gets one initial attempt and up to three retries. Asking the model to correct an unreadable answer uses one of those retries. The table shows how long each attempt can take, not how long the whole PR will take: one [large file](first-review.md#when-a-file-is-reviewed-in-blocks) may need several assessments.

| Request                       | First attempt                                    | Later attempts                   |
| ----------------------------- | ------------------------------------------------ | -------------------------------- |
| Single-model assessment       | 45 seconds                                       | 90 seconds, 3 minutes, 6 minutes |
| Rubberduck assessment         | 1 minute                                         | 2, 4 and 8 minutes               |
| Chat reply                    | 1 minute                                         | 2, 4 and 4 minutes               |
| Connection test or model list | 15 seconds for the test; 10 seconds for the list | Twice as long on each retry      |

If a model provider says when to retry after a rate limit or capacity shortage, Hodges waits at least that long. If the wait won't fit in the request, Hodges doesn't send another attempt. Rubberduck can still return a review from a model that succeeded.

[How Rubberduck changes the work](models.md#what-three-models-do-for-one-file) · [Control concurrent reviews](preferences.md#how-many-calls-run-at-once) · [Guide contents](../../USERGUIDE.md)

## Why explanations take this shape

These are research-informed design choices, not a claim that Hodges has measured a reduction in cognitive load:

- **Explain behaviour, not an inventory.** [Bacchelli and Bird's study of modern code review](https://www.microsoft.com/en-us/research/publication/expectations-outcomes-and-challenges-of-modern-code-review/) found code and change understanding central to reviewing. Hodges asks what changes for a person and why it matters, rather than treating finding defects as the only useful outcome.
- **Keep related changes together.** [Di Biase and colleagues' controlled experiment](https://doi.org/10.7717/peerj-cs.193), with 28 professionals and graduate students, found fewer wrongly reported issues and different context-seeking with coherent change decomposition, but no measured improvement in rationale understanding or defects found. It studied decomposing changes, not AI summaries; grouping an explanation is a design inference, not a replication.
- **Use headings for navigation, not decoration.** In a [study of headings and preview sentences](https://journals.copmadrid.org/psed/art/ed2013a11), headings helped readers remember subtopics but not more individual facts. [Eye-tracking observations](https://www.nngroup.com/articles/layer-cake-pattern-scanning/) show how readers scan descriptive headings to locate information. Neither establishes that headings improve understanding of a PR; the explanation and its evidence still need to stand on their own.
- **Keep the evidence close without expanding it by default.** [Recognition rather than recall](https://www.nngroup.com/articles/ten-usability-heuristics/) and [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) are usability guidance, not code-review experiments. File notes sit beside the lines they describe. Supporting mechanics can stay collapsed; serious consequences and material evidence limits cannot.
- **Make fluent explanations challengeable.** [Buçinca, Malaya and Gajos](https://doi.org/10.1145/3449287) found that explanations alone did not prevent overreliance in an AI-assisted decision task. Their interventions reduced overreliance but were less liked; it was not a code-review study. Hodges keeps source inspection and specific unknowns available without introducing forced checklists, confidence badges or new approval steps.

To evaluate these choices, ask whether someone can explain the behavioural difference, identify the important failure conditions and find the decisive evidence without losing their place. Count missed risks and unnecessary repetition too. Faster approval or opening every file would not establish understanding.
