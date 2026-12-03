# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

**To browse without sending code to a model**, turn off **Preferences → General → Automatically review PRs and files** before opening the PR. Automatic reviews are on by default. With them off, you can still read the diff and choose **Review again** in the PR toolbar beside **Conversations** when you want a whole review.

Choose a repository to list its open PRs. Each card shows the source and target branches and how many commits the source is ahead (**↑**) or behind (**↓**). A dash means “unknown”, not zero. Icons beside the author indicate an existing discussion on the provider website, a draft or a confirmed merge conflict. Being behind isn't proof of a conflict.

The toolbar below the repository selector has two buttons: **Filter** and **Sort**. Choose one to show its options, or choose it again to hide them. Switching panels doesn't change the list; applied filter tags stay visible in either view.

In **Sort**, choose a field and direction, then select **Sort** to apply. Each repository starts with **Time open → Newest first** and remembers the applied order between launches. Choose **Oldest first** to find the longest-waiting PR, or **Risk → Highest first** to see the highest overview ratings first. You can also sort by **Author** or **Approvals**. Missing dates, ratings and approval counts come last in either direction.

In **Filter**, select a field and value, then choose **Filter** to add the tag. An author tag and a draft tag show only that author's drafts; two author tags match either author. PR numbers match exactly; titles match part of the text regardless of case. **My approval → Approved** uses your connected repository account's vote, not a teammate's. **Unapproved** includes unknowns. Remove a tag or choose **Clear filters** to widen the list without closing the PR you're reading.

Choose **Risk status** to filter by the overview rating on each card. Add both **Risky** and **Dangerous** to see either rating. **Not reviewed** finds cards with no review yet; **Partially reviewed** and **Not rated** are separate choices.

Hodges remembers the applied filters for each repository when you switch repositories or reopen the app. **Clear filters** clears only this repository's saved filters. Removing the repository also forgets them.

Beside the author, the file icon shows how many files the PR changes, including deletions and files excluded from model review. `0` means no changed files, a dash means the count is unavailable, and a `+` marks a lower bound when the file list is truncated.

In the list and the open PR, a tick and a number show how many people approved. A `+` means at least that many. If Hodges can't confirm any approvals, it doesn't show the pill. A person-with-check icon beside the count means your approval is included; the open PR also labels it **You**. The list's speech bubble shows the comment count when known; the bubble alone means there are comments but the total is unknown. A pencil on a shaded background marks a draft.

If a refresh finds more comments on a PR authored by your connected repository account, its comments indicator pulses for ten seconds (a steady outline with reduced motion). If you're already reading the PR, its comments badge also says **New**. Otherwise, the status bar shows the PR number until you open it. Select the number to go straight to the PR, even if a filter hides its card.

On a reviewed card, **Overview risk** rates the change. Open the **Description** tab for the separate verdict on the wording. A low-risk change can have an **Incorrect** description. **Out of date** means the PR's source commit has changed since that overview or file was reviewed. A banner above the PR tabs links to the overview's reviewed commit and the current head; individual files have their own status. Choose **Review again** to update a review. Unchanged file diffs can be verified and reused on the new head.

You don't need to review the commit itself. **Previous risk** appears with **Out of date** only when Hodges can confirm that the overview reviewed a different source commit. Changing models, editing the description or reviewing a file again on the same commit doesn't make its risk previous. If the file evidence or review settings change, you can still read the saved overview. Choose **Review again** on **Overview** when you want a new one.

**Partially reviewed** means some files have results but there's no completed overview for the current review. Use the card's **…** menu to refresh, review or cancel without opening it.

### What a review shares

A review sends your model provider the PR title, description, file paths and changes, including documents. A file review can also include unchanged lines and excerpts from related files, such as a test that might disprove a concern. The overview can include text from reviewed files. A commit review includes the commit message and its changes. This is true whether you start a review or it starts automatically. If the material shouldn't go to your provider, keep automatic reviews off and don't send it through a manual review, line explanation or chat.

## Start with the promise

Open **Description** for the author's reason for the change. If that context is in a linked issue or work item, open it separately; Hodges doesn't read the linked discussion.

Screenshots appear inline as you scroll through the description. If you turn off **Automatically load images in PR descriptions** in Preferences, choose **Show image** beside a screenshot's image icon to load just that one. Hodges can read repository-relative images, Azure DevOps PR attachments and publicly readable GitHub uploads. PNG, JPEG, GIF and WebP previews are limited to 5 MiB. For other image hosts or private uploads that require a browser sign-in, choose **Open PR**. The image bytes aren't sent to the model.

While the PR review runs, **Hodges says…** shows its progress. Choose **Cancel review** in the PR toolbar to stop it, or open **Files** to read explanations as they finish. [How a PR review runs](review-order.md) shows what finishes first and why.

When the review finishes, read **Hodges says…** to follow how the storage code reports a failed save and what the editor does next. Below the explanation, [**File risk count** and **Diff notes issues**](risk.md#find-the-reason-behind-a-rating) summarise this PR, regardless of queue filters.

The **Description** badge compares the PR's title and description with the changes. **Clear** means the wording describes the main change; **Good** means it also gives useful specifics about the purpose, scope or effect. **Misleading** means a reader could come away with the wrong impression. **Incorrect** means the evidence contradicts a central claim. For example, “retry saves” is not the same promise as “keep the draft if every retry fails”. The badge is about the wording, not the safety of the code. **No description provided** means there was no description to assess.

Check the coverage note beneath the summary for missing or partial diffs. On a large PR, the overview may use selected file summaries instead of full diffs. If the editor file was left out of the overview, go to **Files** for its own review. If the diff itself is incomplete, check the missing part in the repository.

### When a file is reviewed in blocks

A large file with a small change can still get a single review. For a large diff, **Blocks reviewed: 3 of 8** means three blocks have finished, not that Hodges is reading the fourth block. Two blocks can run at once when slots are free. Each produces a short explanation, scores and any line findings. **Combining file review…** means Hodges is combining all the explanations in source order, in one call when they fit. The final explanation uses your chosen review length. The file gets a new rating only when that step succeeds.

If a block or the final explanation fails, the message identifies the stage and how many blocks can be reused. Choose **Review again** in the same session. With the same diff and settings, progress starts at the saved count, and matching partial merges can also be reused. Hodges checks blocks that used related-file evidence again rather than assuming it still has access.

The diff you see can be shorter than the diff Hodges reviewed. When available, choose **Show full unified diff** or **Show larger unified excerpt** to inspect more text. This view is read-only: choose **Back to review excerpt** for line actions and review notes. Notes outside the excerpt link to the lines on the provider's website. If Hodges cannot obtain a complete text diff, the file list explains why it was not reviewed.

## Follow one behaviour into the diff

Select a section heading such as **Code**, **Tests** or **Configuration** to hide or show its files. **Tests** groups files by path conventions such as `tests/`, `__tests__/`, `*.spec.ts`, `test_*.py`, `*_test.go` and `*Tests.cs`. Tests embedded in production files stay with the code. Grouping doesn't change what gets reviewed. The count stays visible when a section is collapsed. Hodges remembers collapsed sections when you leave and return to the PR in this workspace. Starting a new PR review opens them all again.

1. In **Files**, expand the editor file. Read its explanation, then choose **Diff** to see the additions and deletions. You can read them side by side or in one column. Switching views doesn't call the model.
2. Find the line that clears the draft. Does it run after every save attempt, or only after a successful one? Select the lines and choose **Explain these lines** if you need help with the condition.
3. Check whether autosave uses the same function as the **Save** button. If it does, the change matters in both places. If a caller isn't in the diff, read it in the repository.
4. Look for or run a test that lets the save time out, then checks that the draft is still there.

You may finish with an explanation you can give someone else, or with a precise question the diff doesn't answer. Either is more useful than treating a rating as approval.

### Choose the view that helps you compare

Use **Side by side** to follow a replacement: the old condition is under **Before** and the new one under **After**. Choose **Inline** to read the same change in one column: `-` marks removed lines and `+` marks additions. The two line-number columns refer to the old and new file respectively. Narrow windows start in **Inline**. Once you choose a layout, Hodges uses it for other files until you reload or close the app. If a preview has no complete block to compare side by side, it opens inline without changing your choice. Switching layouts doesn't retrieve missing lines.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
