# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

**To browse without sending code to a model**, turn off **Preferences → Review runs → Automatically review PRs and files** before opening the PR. Automatic reviews are on by default. With them off, you can still read the diff and choose **Review again** in the PR toolbar beside **Conversations** when you want a whole review.

Choose your repository, then select a PR title to open it. If the list is long, use **Filter** to find a PR by number or part of its title. See [Find a pull request](pull-list.md) for the other filters, sort options and badges.

### What a review shares

File reviews send paths and changes to your model provider, including changes to documents. They can also send unchanged lines or excerpts from related files, such as a test that might disprove a concern. In a whole-PR review, a separate check sends the PR title and description to compare them with the reviewed files. The overview uses file evidence and may use context from that check; it doesn't receive the author's wording. A commit review sends the commit message and its changes.

Manual and automatic reviews share the same kinds of evidence. If the material shouldn't go to your provider, keep automatic reviews off and don't request a review, line explanation or chat about it.

## Start with the promise

Open **Description** for the author's reason for the change. If that context is in a linked issue or work item, open it separately; Hodges doesn't read the linked discussion.

Screenshots appear inline as you scroll through the description. If you turn off **Automatically load images in PR descriptions** in Preferences, choose **Show image** beside a screenshot's image icon to load just that one. Hodges can read repository-relative images, Azure DevOps PR attachments and publicly readable GitHub uploads. PNG, JPEG, GIF and WebP previews are limited to 5 MiB. For other image hosts or private uploads that require a browser sign-in, choose **Open PR**. The image bytes aren't sent to the model.

Open **Overview** to see progress under **Hodges says…**. Choose **Cancel review** in the PR toolbar to stop the whole review, or open **Files** to read explanations as they finish.

When the review finishes, read **Hodges says…** to follow how the storage code reports a failed save and what the editor does next. Below the explanation, [**File risk count** and **Diff notes issues**](risk.md#find-the-reason-behind-a-rating) summarise this PR, regardless of filters on the PR list.

The **Description** badge compares the PR's title and description with the changes. **Clear** means the wording describes the main change; **Good** means it also gives useful specifics about the purpose, scope or effect. **Misleading** means a reader could come away with the wrong impression. **Incorrect** means the evidence contradicts a central claim. For example, “retry saves” is not the same promise as “keep the draft if every retry fails”. The badge is about the wording, not the safety of the code. **No description provided** means there was no description to assess.

Check the coverage note beneath the summary for missing or partial diffs. On a large PR, the overview may use selected file summaries instead of full diffs. If the editor file was left out of the overview, go to **Files** for its own review. If the diff itself is incomplete, check the missing part in the repository.

### When a file is reviewed in blocks

A large change may not fit in one model request. **Blocks reviewed: 3 of 8** means three parts have finished; more than one can run at once. **Combining file review…** means Hodges is putting their explanations together. The file gets a rating only when the whole review succeeds. If it fails, choose **Review again** in the same session. Hodges can reuse completed work that still matches the diff and settings.

The diff you see can be shorter than the diff Hodges reviewed. When available, choose **Show full unified diff** or **Show larger unified excerpt** to inspect more text. This view is read-only: choose **Back to review excerpt** for line actions and review notes. Notes outside the excerpt link to the lines on the provider's website. If Hodges cannot obtain a complete text diff, the file list explains why it was not reviewed.

## Follow one behaviour into the diff

In **Files**, select a heading such as **Code**, **Tests** or **Configuration** to show or hide that group. **Tests** groups files by name or location; tests inside production files stay with the code. Collapsing a group doesn't exclude it from review. Starting a whole-PR review reopens the groups.

1. In **Files**, expand the editor file. The diff appears below its review. Read the additions and deletions side by side or in one column. Switching layouts doesn't call the model.
2. Find the line that clears the draft. Does it run after every save attempt, or only after a successful one? Select the lines and choose **Explain these lines** if you need help with the condition.
3. Check whether autosave uses the same function as the **Save** button. If it does, the change matters in both places. If a caller isn't in the diff, read it in the repository.
4. Look for or run a test that lets the save time out, then checks that the draft is still there.

You may finish with an explanation you can give someone else, or with a precise question the diff doesn't answer. Either is more useful than treating a rating as approval.

### Choose the view that helps you compare

Use **Side by side** to follow a replacement: the old condition is under **Before** and the new one under **After**. Choose **Inline** to read the same change in one column: `-` marks removed lines and `+` marks additions. The two line-number columns refer to the old and new file respectively. Narrow windows start in **Inline**. Once you choose a layout, Hodges uses it for other files until you reload or close the app. If a preview has no complete block to compare side by side, it opens inline without changing your choice. Switching layouts doesn't retrieve missing lines.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
