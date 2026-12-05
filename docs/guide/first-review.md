# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

**To browse without sending code to a model**, turn off **Preferences → Review runs → Automatically review PRs and files** before opening the PR. Automatic reviews are on by default. With them off, you can still read the diff and choose **Review again** in the PR toolbar beside **Conversations** when you want a whole review.

Choose your repository, then select a PR title to open it. If the list is long, use **Filter** to find a PR by number or part of its title. See [Find a pull request](pull-list.md) for the other filters, sort options and badges.

### What a review shares

File reviews send paths and changes to your model provider, including changes to documents. They can also send unchanged lines or excerpts from related files, such as a test that might disprove a concern. In a whole-PR review, a separate check sends the PR title and description to compare them with the reviewed files. The overview uses file evidence and may use context from that check; it doesn't receive the author's wording. A commit review sends the commit message and its changes.

Manual and automatic reviews share the same kinds of evidence. If the material shouldn't go to your provider, keep automatic reviews off and don't request a review, line explanation or chat about it.

## Start with the promise

Open **Description** to read what the author says the PR will do. You can read it while Hodges is still loading files, commits and review information. If they link to an issue or work item for context, open it separately; Hodges doesn't read the linked discussion.

Screenshots start loading as you scroll toward them. If you [turn off automatic image loading](preferences.md#workspace), choose **Show image** to load one. When you reopen a description, Hodges shows cached images while it checks for updates. You can see when a check is running in the status bar. If an image changed, the new version replaces it in place. If Hodges can't confirm access or load the image, it removes the preview and shows the error. These previews stay in memory, not on disk.

Hodges can preview PNG, JPEG, GIF and WebP images up to 5 MiB from the repository at the PR's head commit, public GitHub uploads, GitLab project uploads or Azure DevOps PR attachments. If a preview can't be displayed, choose **Retry image** to download a fresh copy. You can also choose **Open PR** (or **Open MR**) to view it on the provider's website.

The description check reads text, including any image links in that text. It doesn't send the images themselves to the model.

Once Hodges has reviewed the files, look at the badge on **Description**. **Clear** means the wording describes the main change; **Good** means it also explains something useful, such as who it affects. **Misleading** means you could come away with the wrong impression. **Incorrect** means the code contradicts a central claim. For example, retrying a save doesn't guarantee the editor will keep the draft if every retry fails. These labels describe the wording, not the risk. An empty description has no badge.

The **Hodges says…** panel explains what matches or differs. Use the copy icon beside its heading to copy the explanation. The **Description** panel below it shows the author's original text. The explanation is based on the file summaries available to the check, not a second inspection of the diff. Older saved verdicts may have no explanation; opening one doesn't run another check just to add it.

## Read the overview

Open **Overview** and look under **Hodges says…**. If there's a saved overview, you can read it as soon as Hodges confirms access, while the files and commits load. This doesn't start another review. While a review runs, you can read finished explanations in **Files**, or choose **Cancel review** in the PR toolbar to stop the whole review.

The overview starts with what changes: for example, the editor now keeps the draft after a failed save. It connects supporting edits, such as a test that exercises the failure, to that behaviour. A separate change, such as a new default retry limit, gets its own explanation rather than being folded into “updated tests and configuration.” This doesn't change which files are reviewed or their order in **Files**. Below the overview, [**Files by risk rating** and **Hodges review notes**](risk.md#find-the-reason-behind-a-rating) help you choose which file to open.

If the overview doesn't name the editor file, it may have explained the editor and its tests together. Open **Files** for the editor's own review. See [what the overview covers](review-order.md#3-overview-how-do-the-edits-work-together) if a diff is missing or GitLab can't supply the full list.

### Walk through this change

When the main behaviour can be traced across files, expand **Walk through this change** in the Overview. Choose any step to see its explanation beside the reviewed lines, then use **Next step** or **Previous step** without leaving the Overview. For the draft example you might follow the save handler into its failure branch, then open the assertion that checks whether the draft survived. A test assertion shows what the test checks, not that it passed.

**Before** and **After** point to removed and added lines; **Unchanged context** points to a line present on both sides. For source outside the diff, the link opens the exact line at the reviewed commit on the repository website. An unchanged file can appear only if Hodges already inspected it during the review. **Not verified** identifies a missing part of the explanation. If there isn't enough evidence for a useful route, there's no walkthrough. Opening or stepping through one doesn't ask the model another question.

### When a file is reviewed in blocks

If one file's diff is too large for a single request, Hodges reviews it in blocks. **Blocks reviewed: 3 of 8** means three parts of that file have finished. At **Combining file review…**, Hodges compares their explanations. If two blocks describe the same change to the save handler, it can explain that change once. The scores and line notes come from the block reviews, not from this final wording.

If a block or the final explanation fails, the file gets no new rating. Choose **Review again** in the same session so Hodges can reuse completed work that still matches. If you were [repeating a saved file review](updates.md#ask-for-a-fresh-explanation), the old result is still available.

The diff you see can be shorter than the diff Hodges reviewed. Choose **Show full unified diff** or **Show larger unified excerpt** when available to read more lines. Choose **Back to review excerpt** to select lines or read Hodges' notes beside them. A review note outside the excerpt links to the lines on the provider's website. If Hodges can't get a complete text diff, the file list explains why it wasn't reviewed.

## Follow one behaviour into the diff

In **Files**, select a heading such as **Code**, **Tests** or **Configuration** to show or hide that group. **Tests** groups files by name or location; tests inside production files stay with the code. Collapsing a group doesn't exclude it from review. Starting a whole-PR review reopens the groups.

On a large PR, more rows appear as you scroll. You can also choose **Show more files**. This only changes how many rows are on screen, not which files Hodges reviews.

1. In **Files**, expand the editor file. The diff appears below its review. Read the additions and deletions side by side or in one column. Switching layouts doesn't call the model.
2. Find the line that clears the draft. Does it run after every save attempt, or only after a successful one? Select the lines and choose **Explain these lines** if you need help with the condition.
3. Check whether autosave uses the same function as the **Save** button. If it does, the change matters in both places. If a caller isn't in the diff, read it in the repository.
4. Look for or run a test that lets the save time out, then checks that the draft is still there.

You may finish with an explanation you can give someone else, or with a precise question the diff doesn't answer. Either is more useful than treating a rating as approval.

### Read user comments

You don't need a review to read what other people wrote. Where to look depends on what they commented on:

- **The PR or MR as a whole:** Open **Comments**, just after **Commits**. The tab appears only when Hodges finds general comments. If everyone commented on files, look in **Files** instead.
- **A file or line:** In **Files**, a speech bubble after the change type counts the comments and replies Hodges can show for that file. Expand the row. Whole-file comments appear above the diff; line comments sit beside the **Before** or **After** line. For a line beyond the preview, open **User comments outside this excerpt**.

Each **User comment** has a speech bubble, the author's name and the posting time in your time zone. **Reply to** names the person being answered. If the original comment isn't visible, a known reply is labelled **Reply** and stands on its own. On GitHub, general PR comments appear as separate posts; replies to file comments can be nested.

A warning triangle labelled **Hodges review note** is a finding from the model, not a posted comment. Hodges doesn't send posted comments to the model for reviews or [chat](questions.md), and they don't affect ratings.

To reply or read an older thread that no longer matches the diff, open the PR or MR on the provider's website. To hide posted comments in Hodges, turn off [**Show user comments**](preferences.md#workspace).

### Choose the view that helps you compare

Use **Side by side** to follow a replacement: the old condition is under **Before** and the new one under **After**. Choose **Inline** to read the same change in one column: `-` marks removed lines and `+` marks additions. The two line-number columns refer to the old and new file respectively. Narrow windows start in **Inline**. Once you choose a layout, Hodges uses it for other files until you reload or close the app. If a preview has no complete block to compare side by side, it opens inline without changing your choice. Switching layouts doesn't retrieve missing lines.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
