<a name="how-a-pr-review-runs"></a>

# How a review runs

**Files first, overview last.** You can read file reviews as they finish. For a pushed branch, Hodges uses the changes since the branch and its target last shared a commit. For a PR or MR, it uses the request's comparison and checks the author's description when available. [Reviewing one commit in a request](updates.md#inspect-a-commit) is a separate action.

Explanations aim to show the relevant difference and its consequence, not just name the implementation: "Failed saves used to clear the draft; they now keep it so you can retry." A new feature doesn't need an invented "before". A specific unknown belongs beside the claim it limits, such as whether autosave uses the changed handler. Seeing a test assertion isn't evidence that it ran or passed.

## Read the status bar

The status bar combines activity across repositories in this window. The counts measure different things:

- **Reviews running** counts active branch, PR, MR and commit reviews, including overview rewrites and description checks. A standalone file review counts under files instead.
- **Files in progress** counts files being checked, once per file even if it's split into blocks. **Not started** counts files still waiting to be checked.
- **Model calls in flight** counts calls using a [review slot](preferences.md#how-many-calls-run-at-once). **Queued** counts calls waiting for a slot.

You can see **18 not started** and **0 queued** because Hodges requests calls as it reaches each file. A saved review may need no call, while [Rubberduck](models.md#what-three-models-do-for-one-file) can use several for one file. Calls can continue after the last file finishes while Hodges writes the overview.

## 1. Files: what changed here?

Hodges asks about the changed lines in each eligible file. On a PR it can also use the updated file for context or [reuse a matching review](updates.md#know-what-gets-reviewed-again). See [risk ratings](risk.md) for the scorecards and excluded file types.

**Missing diff or a rename?** If the provider omits a diff, Hodges can sometimes reconstruct it from the old and new versions. For a reported rename, Hodges checks whether the contents match before treating it as a move without edits. If Hodges can't verify the change, **Files** explains why the file wasn't reviewed.

The number on **Files** normally tells you how many changed files the provider listed. While Hodges checks files, it shows progress instead, such as **3/8**. That means three checks finished, not three new reviews: a result can be reused, a diff can be unavailable or a review can fail. The overview shows how many file reviews were reused and how many were written this run. Open **Files** to read each result as it arrives.

Beside the first file group, choose **Exactly** or **At least**, pick a risk level, then select **Filter**. For example, **At least** **Medium** shows Medium, Risky and Dangerous files. With **Exactly**, choose **Not rated** for reviews without a rating, **Not reviewed** for files without a displayed review, or **All files** to clear the filter. Filtering doesn't skip files during review or change the overview. On a PR or MR, Hodges remembers the filter for that request.

## 2. Description: does the wording match the files?

**PRs and MRs only.** A branch has no request description. When you reopen a reviewed PR, **Description** can show its saved verdict while files load. A spinner means Hodges is rechecking the wording.

During a whole-PR review, **Hodges says…** on that tab distinguishes waiting for file reviews from checking the wording. The check compares the title and description with the available file summaries, not the raw diffs. On a large PR, only some summaries may fit.

| Verdict        | What it means                                                                                |
| -------------- | -------------------------------------------------------------------------------------------- |
| **Clear**      | The title and description together describe the main change accurately.                      |
| **Good**       | The description is accurate and adds useful detail, such as who is affected.                 |
| **Misleading** | The wording or a missing detail could give the reader the wrong impression.                  |
| **Incorrect**  | The reviewed files contradict a central claim. Missing evidence alone isn't a contradiction. |

Hodges skips the check if the description is empty or no file was reviewed. A failed check doesn't prevent an overview. Older saved verdicts may have no explanation; reopening them doesn't run the check just to add one. To check edited wording without rerunning the files, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

## 3. Overview: how do the edits work together?

Hodges uses the file explanations and diffs to write the **Overview**. A single-change overview opens with its effect. For several changes, it gives the count and a heading for each, most important first. For example, **Failed jobs resume at their last checkpoint** explains what a change does; the bullets beneath can describe when recovery works and where it stops. The order is not a ranking of file risk scores.

If the work looks mostly like a refactor, the overview explains what moved and what still works the same. For example, moving retries into a shared helper doesn't introduce retries. Changing the limit from three attempts to five does change behaviour, even if it's one line in a large move. Hodges compares the old and new code across files, including renames, where the evidence allows. Identical text alone can't tell you whether callers still reach it.

Rerunning a complete, saved **PR or MR** overview keeps its change count if the source, target and file list still match. The explanations and ratings can change. An incomplete review doesn't establish a count.

On a PR, a description rated **Good** can supply a useful detail for the overview. If the wording could give the wrong impression, **Description** explains why. The risk rating comes from the files, not the wording.

If the full diffs don't fit in one request, Hodges uses summaries and findings. Unlike the description check, the overview must account for **every completed file review**. When even the summaries won't fit, the primary model reads them in groups. The overview shows how many groups are ready before the final explanation is written. Those are groups of file reviews, not a count of distinct changes. If a group fails, you see an error rather than an overview that silently leaves out files.

After a push, Hodges can reuse a group's explanation in the same session if its evidence, model and instructions still match. It writes a new overview from the whole set. **Writing the final PR overview** means the model has started that step. The timer shows elapsed time, not an estimate of time remaining.

A new API, its callers and its tests can share one explanation even if they were reviewed in different groups. The [review length](preferences.md#review-style) controls the depth of these explanations, not which high-level changes count.

The coverage note tells you how many files were reviewed and whether any reviews failed, diffs were missing or the provider's list was incomplete. To repeat just the overview, see [Ask for a fresh explanation](updates.md#ask-for-a-fresh-explanation).

For a serious problem, the overview explains who is affected, when and what can go wrong. The [file note](risk.md#find-the-reason-behind-a-rating) points to the cause at the changed line.

**On GitLab**, Hodges needs complete file and commit lists before starting a whole-MR review. For example, GitLab may report `1000+` changed files without identifying them all. If either list is incomplete or Hodges can't verify an eligible file's change, you won't get a new overall rating. You can still open listed files and read their individual reviews when available.

### Trace a change to its files

In a PR, MR or branch **Overview**, select a heading marked **Sources** to show or hide its evidence. For a single change, **Sources** can appear below the explanation instead. With the keyboard, use **Tab** to focus the control and **Enter** or **Space** to toggle it. The list starts closed. The explanation stays visible either way.

**Sources · 3** means three distinct changed files contributed to this section, not that every file supports every bullet. A file can appear under more than one heading. Use the list to check the explanation, not as proof that it's correct or that a linked test passed.

Choose **Follow this change** to open the first available source, even if there's only one. Or select any path to go there directly. **Previous** and **Next** follow the same order as **Sources**: code and configuration first, then tests, then supporting documentation. Two steps can point to different blocks of the same file. This is a reading order, not a risk ranking or a guarantee of the order the code runs in.

**After** refers to the new version and **Before** to the old one. Where possible, Hodges scrolls to the specific lines added or removed and marks them in blue. If it can identify only the block, the marked range includes surrounding context. **File diff** means no specific block was identified. If the linked lines aren't in the displayed excerpt, Hodges says so rather than highlighting a different edit.

Hodges temporarily shows all files without changing your saved risk filter. **Back to overview** closes the file and restores focus to the expanded source list. Switching straight to the **Overview** tab also closes that file. Following the evidence doesn't ask the model for another explanation.

**No Sources label?** Older saved reviews may have no sources or only file links. Browse **Files** directly, or use [**Rewrite overview**](updates.md#ask-for-a-fresh-explanation) with matching file reviews.

**Can't open a path?** Wait for the comparison to load. Hodges enables a path only if the displayed comparison matches the reviewed one and the file is listed. [After a push](updates.md#know-what-gets-reviewed-again), a saved overview can still show paths from the earlier comparison.

## How long will Hodges wait?

Each model assessment gets one initial attempt and up to three retries. Asking the model to correct an unreadable answer uses one retry. These limits apply to an attempt, not the whole review: one [large file](first-review.md#when-a-file-is-reviewed-in-blocks) may need several assessments.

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
