# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

**To browse without sending code to a model**, turn off **Preferences → Review runs → Automatically review PRs and files** before opening the PR. Automatic reviews are on by default. With them off, you can still read the diff and choose **Review again** in the PR toolbar beside **Conversations** when you want a whole review.

Choose your repository, then select a PR title to open it. If the list is long, use **Filter** to find a PR by number or part of its title. See [Find a pull request](pull-list.md) for the other filters, sort options and badges.

### What a review shares

File reviews send paths and changes to your model provider, including changes to documents. They can also send unchanged lines or excerpts from related files, such as a test that might disprove a concern. In a whole-PR review, a separate check sends the PR title and description to compare them with the reviewed files. The overview uses file evidence and may use context from that check; it doesn't receive the author's wording. A commit review sends the commit message and its changes.

Manual and automatic reviews share the same kinds of evidence. If the material shouldn't go to your provider, keep automatic reviews off and don't request a review, line explanation or chat about it.

## Start with the promise

Open **Description** to read what the author says the PR will do. If they link to an issue or work item for context, open it separately; Hodges doesn't read the linked discussion.

Screenshots appear inline as you scroll through the description. If you turn off **Automatically load images in PR descriptions** in Preferences, choose **Show image** beside a screenshot's image icon to load just that one. Hodges can read repository-relative images, Azure DevOps PR attachments and publicly readable GitHub uploads. PNG, JPEG, GIF and WebP previews are limited to 5 MiB. For other image hosts or private uploads that require a browser sign-in, choose **Open PR**. The image bytes aren't sent to the model.

For a GitLab.com MR, Hodges reads repository images at the MR's head commit and Markdown uploads belonging to the project (`/uploads/<secret>/<filename>`). It doesn't fetch external image URLs. Choose **Open MR** to view an unsupported image on GitLab.

Once Hodges has reviewed the files, look at the badge on **Description**. **Clear** means the wording describes the main change; **Good** means it also explains something useful, such as who it affects. **Misleading** means you could come away with the wrong impression. **Incorrect** means the code contradicts a central claim. For example, retrying a save doesn't guarantee the editor will keep the draft if every retry fails. These labels describe the wording, not the risk. An empty description has no badge.

## Read the overview

Open **Overview** and look under **Hodges says…**. While the review runs, you can read finished explanations in **Files**, or choose **Cancel review** in the PR toolbar to stop the whole review.

When the overview is ready, use it to trace how the storage code reports a failed save and what the editor does next. Below it, [**File risk count** and **Diff notes issues**](risk.md#find-the-reason-behind-a-rating) help you choose which file to open.

If the overview doesn't name the editor file, that doesn't mean it was skipped. Hodges may [explain the editor and its tests together](review-order.md#3-overview-how-do-the-edits-work-together). Open **Files** for the editor's own review. The coverage note below the overview tells you if any diffs were unavailable or the provider's file list was incomplete.

If GitLab caps the file list or Hodges can't get a reviewable diff for an eligible file, you can still read the available files and their reviews. Hodges won't give the whole MR a rating from incomplete evidence.

### When a file is reviewed in blocks

If one file's diff is too large for a single request, Hodges reviews it in blocks. **Blocks reviewed: 3 of 8** means three parts of that file have finished. At **Combining file review…**, Hodges compares their explanations. If two blocks describe the same change to the save handler, it can explain that change once. The scores and line notes come from the block reviews, not from this final wording.

If a block or the final explanation fails, the file gets no new rating. Choose **Review again** in the same session so Hodges can reuse completed work that still matches. If you were [repeating a saved file review](updates.md#ask-for-a-fresh-explanation), the old result is still available.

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
