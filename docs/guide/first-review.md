<a name="understand-your-first-pr"></a>

# Understand your first change

Suppose you asked a coding agent to keep a draft when a save fails. It changed the editor, storage code and tests. Before you open a PR, you want to answer one question: **if the save times out, what stops the editor from clearing the draft?** You can investigate on your pushed branch. If a teammate has already opened a PR, you can follow the same question there.

<a name="before-you-open-the-pr"></a>

## Choose what to read

**To browse without sending code to a model**, turn off **Preferences → Review runs → Automatically review PRs and files** before opening the change. This switch also applies to branches and is on by default. With it off you can read the diff, then choose **Review all files** when you're ready.

- **Working on a branch:** [Add your pushed branch](pull-list.md#understand-a-branch-before-opening-a-pr-or-mr) and open its card. Start with **Overview** or **Files**. No PR is needed.
- **Reading an open PR or MR:** [Select its title](pull-list.md#find-a-pull-request). You can also read the author's **Description** and any posted comments.

### What a review shares

Reviews send changed paths and diffs to your model provider, including changes to documents. A branch review uses the branch comparison. A PR or MR file review can also send the updated file or excerpts from related files, such as a test that might disprove a concern.

On a PR or MR, a separate check compares the author's title and description with file summaries. The overview can use a detail from that check, not the author's wording. A commit review sends the commit message and its changes. [Follow-up questions](questions.md) can include the request's title and description as well as the review evidence. Hodges doesn't include posted comments or attached images in these requests.

Manual and automatic reviews share the same kinds of evidence. If the material shouldn't go to your provider, keep automatic reviews off and don't request a review, line explanation or chat about it.

## Start with the promise

On a PR or MR, open **Description**. The lower panel shows what the author says the change will do. If the author links to an issue or work item, open it separately; Hodges doesn't read the linked discussion. On a branch, use the behaviour you intended as your starting point and go straight to the overview.

The description check reads the text, including image links. Screenshots in descriptions and comments load as you scroll toward them unless you've chosen to [load images by hand](preferences.md#images-in-descriptions-and-comments).

Above the author's text, **Hodges says…** explains the [description verdict](review-order.md#2-description-does-the-wording-match-the-files). Look for the distinction that matters in this example: retrying a save isn't the same as keeping the draft if every retry fails. The copy icon copies the explanation, not the author's text.

## Read the overview

Open **Overview** and look under **Hodges says…**. It describes the changes Hodges reviewed, not any later edits. While a review runs, you can read finished explanations in **Files** or choose **Cancel review**. Your [review settings](preferences.md#review-runs) control what happens after a push.

Look for an explanation such as **Failed saves keep the draft**. The editor change and its test belong together. An independent change, such as a new default retry limit, gets its own explanation. The [status bar](review-order.md#read-the-status-bar) shows work across repositories, not just the change you're reading.

### When a file is reviewed in blocks

If one file's diff is too large for a single request, Hodges reviews it in blocks. **Blocks reviewed: 3 of 8** means three parts of that file have finished. At **Combining file review…**, Hodges compares their explanations. If two blocks describe the same change to the save handler, it can explain that change once. The scores and line notes come from the block reviews, not from this final wording.

If a block or the final explanation fails, the file gets no new rating. On a PR, retrying in the same session can reuse completed blocks that still match. If you were [repeating a saved file review](updates.md#ask-for-a-fresh-explanation), the old result is still available.

The diff you see can be shorter than the diff Hodges reviewed. In a PR, choose **Show full unified diff** or **Show larger unified excerpt** when available to read more lines. Choose **Back to review excerpt** to select lines or read Hodges' notes beside them. [How Hodges handles missing diffs and renames](review-order.md#1-files-what-changed-here).

## Follow one behaviour into the diff

Expand [**Sources**](review-order.md#trace-a-change-to-its-files) for **Failed saves keep the draft**. Choose **Follow this change** to start at the first step, or select the editor's path to jump straight there. Hodges switches to **Files**. Look for the blue highlight in the diff.

1. Read the diff below the editor file's review. Compare the additions and deletions side by side or in one column. Switching layouts doesn't call the model.
2. Find the line that clears the draft. Does it run after every save attempt, or only after a successful one? Select the lines and choose **Explain these lines** if you need help with the condition.
3. Check whether autosave uses the same function as the **Save** button. If it does, the change matters in both places. If a caller isn't in the diff, read it in the repository.
4. Use **Next** to reach the test. Does it let the save time out and then check that the draft is still there? Use **Previous** to compare the assertion with the condition in the editor. Run the test yourself if you can.
5. Choose **Back to overview** to close the file and return to the same expanded source list.

You may finish with an explanation you can give someone else, or with a precise question the diff doesn't answer. Either is more useful than treating a rating as approval.

### Browse files directly

If there's no source list or the file you want isn't listed, open **Files** directly. Expand a group such as **Code**, **Tests** or **Configuration**. [Files by risk rating and Hodges review notes](risk.md#find-the-reason-behind-a-rating) can help you choose where to look first. Collapsing a group or choosing **Show more files** changes what you see, not which files Hodges reviews.

On a PR or MR, a short commit ID beside a file links to the last commit in the request that touched it, when Hodges can confirm which one that was. To see the files changed in one commit, open [**Commits → Files in this commit**](updates.md#inspect-a-commit).

### Read user comments

Posted comments belong to a PR or MR, not to a standalone branch. You don't need a model review to read them:

- **The PR or MR as a whole:** Open **Comments**, just after **Commits**. The tab appears only when Hodges finds general comments. If everyone commented on files, look in **Files** instead.
- **A file or line:** In **Files**, a speech bubble after the change type counts the comments and replies Hodges can show for that file. Expand the row to read line comments beside the **Before** or **After** line. For a line beyond the preview, open **User comments outside this excerpt** below the diff.

Open **Other user comments on this file** below the diff for whole-file comments and threads that Hodges couldn't place. On Azure DevOps, Hodges can show the previous line and iteration. **On an earlier version of this line** means a later push replaced the line.

Each **User comment** has a speech bubble, the author's name and the posting time in your time zone. **Reply to** names the person being answered. If the original comment isn't visible, a known reply is labelled **Reply** and stands on its own. On GitHub, general PR comments appear as separate posts; replies to file comments can be nested.

**Open**, **Resolved** and **Closed** describe the thread, not the PR. Replies share the thread's status. An amber speech bubble in **Files** means at least one thread is open. The number still counts all comments and replies. If the provider doesn't report a status, Hodges leaves the label off.

A warning triangle labelled **Hodges review note** is a finding from the model. Posted comments don't affect ratings.

To reply or read an older thread that no longer matches the diff, open the PR or MR on the provider's website. To hide posted comments in Hodges, turn off [**Show user comments**](preferences.md#workspace).

### Choose the view that helps you compare

Use **Side by side** to follow a replacement: the old condition is under **Before** and the new one under **After**. Choose **Inline** to read the same change in one column: `-` marks removed lines and `+` marks additions. The two line-number columns refer to the old and new file respectively. Narrow windows start in **Inline**. Once you choose a layout, Hodges uses it for other files until you reload or close the app. If a preview has no complete block to compare side by side, it opens inline without changing your choice. Switching layouts doesn't retrieve missing lines.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
