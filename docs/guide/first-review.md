# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

**To browse without sending code to a model**, turn off **Preferences → Review runs → Automatically review PRs and files** before opening the PR. Automatic reviews are on by default. With them off, you can still read the diff and choose **Review all files** in the PR toolbar beside **Conversations** when you want a whole review.

If failure handling is something you regularly review, you can [add instructions in **Review guidance**](preferences.md#personalise-reviews-with-additional-instructions) before the first review: “When a save fails, explain what the user sees and whether their work survives.”

Choose your repository, then select a PR title to open it. If the list is long, use **Filter** to find a PR by number or part of its title. See [Find a pull request](pull-list.md) for the other filters, sort options and badges.

### What a review shares

File reviews send paths and changes to your model provider, including changes to documents. They can also send unchanged lines or excerpts from related files, such as a test that might disprove a concern. In a whole-PR review, a separate check sends the PR title and description to compare them with the reviewed files. The overview uses file evidence and may use context from that check; it doesn't receive the author's wording. A commit review sends the commit message and its changes.

Manual and automatic reviews share the same kinds of evidence. If the material shouldn't go to your provider, keep automatic reviews off and don't request a review, line explanation or chat about it.

## Start with the promise

Open **Description**. The lower panel shows what the author says the PR will do. You can read it while the files and commits load. If the author links to an issue or work item, open it separately; Hodges doesn't read the linked discussion.

Screenshots load as you scroll toward them, unless you've chosen to [load images by hand](preferences.md#images-in-descriptions-and-comments). The description check reads the text, including image links, but doesn't send the images to the model.

Above the author's text, **Hodges says…** explains the [description verdict](review-order.md#2-description-does-the-wording-match-the-files). Look for the distinction that matters in this example: retrying a save isn't the same as keeping the draft if every retry fails. The copy icon copies the explanation, not the author's text.

## Read the overview

Open **Overview** and look under **Hodges says…**. You can often read a saved overview while the files and commits load. It describes the commit Hodges reviewed. If a refresh finds new commits, your [automatic review settings](preferences.md#review-runs) decide whether Hodges starts another review. While it runs, you can read finished explanations in **Files** or choose **Cancel review** in the PR toolbar.

The overview starts with the main change. If the editor now keeps the draft, a new test for a failed save helps explain that behaviour. An independent change, such as a new default retry limit, gets its own explanation. To inspect a file the overview doesn't name, open **Files**. [Files by risk rating and Hodges review notes](risk.md#find-the-reason-behind-a-rating) can help you choose where to look first.

### Walk through this change

When the main behaviour can be traced across files, expand **Walk through this change** in the Overview. Choose any step to see its explanation beside the reviewed lines, then use **Next step** or **Previous step** without leaving the Overview. For the draft example you might follow the save handler into its failure branch, then open the assertion that checks whether the draft survived. A test assertion shows what the test checks, not that it passed.

An overview point can also offer **Inspect change**. It opens the supporting step in the same walkthrough, not another explanation. Choose **Return to overview point** to return keyboard focus to where you started. Not every point has a supported route through the supplied source, and older saved reviews may have no direct links. Opening evidence isn't recorded as having read or understood it.

**Before** and **After** point to removed and added lines; **Unchanged context** points to a line present on both sides. For source outside the diff, the link opens the line at the reviewed commit. **Not verified** stays visible even when the walkthrough is collapsed. It names a specific limit of the evidence, not a confidence score. Hodges hides the walkthrough if the commits being compared have changed or it can't point to enough reviewed lines. Stepping through it doesn't call the model again.

### When a file is reviewed in blocks

If one file's diff is too large for a single request, Hodges reviews it in blocks. **Blocks reviewed: 3 of 8** means three parts of that file have finished. At **Combining file review…**, Hodges compares their explanations. If two blocks describe the same change to the save handler, it can explain that change once. The scores and line notes come from the block reviews, not from this final wording.

If a block or the final explanation fails, the file gets no new rating. Choose **Review again** in the same session so Hodges can reuse completed work that still matches. If you were [repeating a saved file review](updates.md#ask-for-a-fresh-explanation), the old result is still available.

The diff you see can be shorter than the diff Hodges reviewed. Choose **Show full unified diff** or **Show larger unified excerpt** when available to read more lines. Choose **Back to review excerpt** to select lines or read Hodges' notes beside them. A review note outside the excerpt links to the lines on the provider's website. If Hodges can't get a complete text diff, the file list explains why it wasn't reviewed.

## Follow one behaviour into the diff

In **Files**, select a heading such as **Code**, **Tests** or **Configuration** to show or hide that group. **Tests** groups files by name or location; tests inside production files stay with the code. Collapsing a group doesn't exclude it from review. Starting a whole-PR review reopens the groups.

On a large PR, more rows appear as you scroll. You can also choose **Show more files**. This only changes how many rows are on screen, not which files Hodges reviews.

The short commit ID beside a file opens the last commit in the request that changed that file on the repository website. It arrives with the filename and change type; scrolling doesn't fetch commit history. On large requests or with limited repository access, some files may have no pill: Hodges only links commits it can confirm without an unbounded history search. Select the file name to open its diff in Hodges.

To see the change from the other direction, open a commit in **Commits**. The file count loads without expanding **Files in this commit**, even on your first visit. Expand it to see the paths changed by that commit, even if a later commit changed them again. You don't need to run a review.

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

Screenshots in comments and replies follow the [same image preference](preferences.md#images-in-descriptions-and-comments) as the description. If automatic loading is off, choose **Show image** beside the screenshot you want to see.

A warning triangle labelled **Hodges review note** is a finding from the model, not a posted comment. Hodges doesn't send posted comments to the model for reviews or [chat](questions.md), and they don't affect ratings.

To reply or read an older thread that no longer matches the diff, open the PR or MR on the provider's website. To hide posted comments in Hodges, turn off [**Show user comments**](preferences.md#workspace).

### Choose the view that helps you compare

Use **Side by side** to follow a replacement: the old condition is under **Before** and the new one under **After**. Choose **Inline** to read the same change in one column: `-` marks removed lines and `+` marks additions. The two line-number columns refer to the old and new file respectively. Narrow windows start in **Inline**. Once you choose a layout, Hodges uses it for other files until you reload or close the app. If a preview has no complete block to compare side by side, it opens inline without changing your choice. Switching layouts doesn't retrieve missing lines.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
