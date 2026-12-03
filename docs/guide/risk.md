# Read risk ratings and line notes

Use the rating to decide what to read next, not whether to merge. A large rename might change nothing for a user. Removing one check might cause someone to lose their draft. Hodges rates the consequence the change introduces, not its size or who wrote it.

## What the labels mean

| Rating            | How to read it                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| **0 · OK**        | The review found no added risk in what it could see.                                             |
| **1 · Low**       | Something can go wrong, but recovery is easy, such as refreshing a stale view.                   |
| **2 · Medium**    | A task can break, but there's a practical workaround.                                            |
| **3 · Risky**     | An important task can fail without a practical workaround, or recovery takes substantial effort. |
| **4 · Dangerous** | The change could cause severe harm, such as permanently losing someone's work.                   |

**Not reviewed** means there's no current review for your settings. **Not scored** means one area couldn't be assessed. **Not rated** means there's no overall rating: evidence might be missing, or a serious concern couldn't be confirmed. None means “safe”.

## Find the reason behind a rating

In a completed PR **Overview**, look below the explanation. The pill beside **File risk count** tells you how many eligible files were reviewed. The rating pills below it show how many files have each rating, including zero. Only current file reviews for this PR count: an unreviewed file isn't **OK** or **Not rated**.

The pill beside **Diff notes issues** gives the total number of notes; the labels below it group them by issue type. For example, **Risky 1** and **Data loss 2** can mean one risky file has two notes about data loss. Issue colours distinguish categories, not severity. Expand **Risk by area** for the reasoning behind the PR's overall rating.

In **Files**, the highest-rated files come first within **Code**, **Configuration** and **Documentation**. Open a reviewed file and expand **Risk by area** above the diff. The diff stays visible so you can check each score against the changed lines. A setting raises different questions from a recovery guide: does the program actually use the new setting? Could a reader following the guide delete their only backup? The scorecard explains the reasoning for that kind of change. Images (including SVGs), PDFs and data files such as CSVs appear separately. Hodges doesn't review their contents or give an assets-only PR a rating.

For a **Risky** or **Dangerous** file finding, switch to **Diff**. The note points to the affected lines and explains what could break and when. A note on a deletion is about the effect of _losing_ those lines. Use the arrows on a note to move between findings, or the file toolbar arrows to visit the next reviewed file. You can copy a note or summary; neither is posted to the PR.

Before reporting a serious finding, Hodges checks the diff and up to three related excerpts for evidence against it. That's not a search of the whole repository. If the code doesn't support a serious finding, there needn't be a note.

For example, a note on a removed timeout guard might say that a failed save now clears the only copy of a draft. Read the replacement path before accepting that conclusion. If the caller keeps a recoverable draft, the consequence is different. The review details say whether Hodges used related files or only this file. You can [ask about the guard or its caller](questions.md) without posting anything to the PR.

## Why the file, PR and commit can have different ratings

A file review looks at one file. The PR overview asks how the changes work together. Another file may handle the failure, so the PR can rate lower than the highest-rated file, but not higher. The latest commit is assessed against its parent: changes in that commit can make one another more serious. If Hodges can't confirm the concern, it leaves the commit unrated and explains why.

<details>
<summary>How the scores are combined</summary>

| Change                           | Areas and weights                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Code                             | Correctness and reliability 40%, security 25%, design and maintainability 20%, performance and resources 15%.       |
| Documentation                    | Safety of guidance 40%, completeness and consistency 35%, clarity 25%.                                              |
| Configuration                    | Validity and effective settings 30%, access and exposure 30%, consumer compatibility 25%, rollout and recovery 15%. |
| Mixed or incomplete PR or commit | End-to-end behaviour 35%, agreement across files 25%, safety and access 25%, rollout and recovery 15%.              |

For a file reviewed in several change blocks, each area's score is the highest supported score for that area in any block. Hodges then combines the areas: if any area scores 3 or 4, the highest score is the overall rating. Otherwise it rounds the weighted average of the scored areas, without rounding a regression down to OK. Missing evidence doesn't count as zero. In documentation, clarity or completeness issues alone rate at most Medium. Hodges assesses the supplied text; it doesn't verify external facts.

</details>

[Check a finding in the diff](first-review.md#follow-one-behaviour-into-the-diff) · [Guide contents](../../USERGUIDE.md)
