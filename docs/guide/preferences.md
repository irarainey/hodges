# Make reviews work for you

From the workspace, press `Ctrl` + `P` to open **Preferences**. On desktop, you can also choose **File → Preferences…**. The File menu stays visible during setup, but Preferences is disabled until you open the workspace. You can change settings on several tabs before choosing **Save** or **Cancel**. Account actions such as **Test connection** and **Sign out** don't wait for **Save**.

<a name="refresh-the-list-of-open-prs"></a>
<a name="make-the-diff-easier-to-read"></a>

## Workspace

Under **Display**, choose a light or dark theme (dark is the default). **Show PR timestamp** sets the time shown in both the PR list and the open PR. Choose **Opened** (the default) or **Last updated**. If the provider doesn't give an update time, Hodges shows the latest source commit's time instead. If neither time is available, the card shows a dash and the open PR leaves the time blank. This setting doesn't change the [sort order](pull-list.md#filter-or-sort-the-list).

**Timestamp format** lets you choose a local date and time or a relative time. For example, a PR opened 14 minutes ago reads **Opened less than 20 minutes ago**. Relative times use ten-minute intervals for the first hour, then whole hours and days.

**Show user comments** is on by default. Turn it off to hide the **Comments** tab, file comment counts and [posted comments](first-review.md#read-user-comments). Hodges stops fetching comments for display. The overall PR comment count and Hodges' review notes are unaffected.

Under **List refresh**, choose how often Hodges checks the selected repository: 1, 5, 10, 20 or 30 minutes (default 5). The same interval applies whichever repository you select. Turn off **Automatically refresh the list** to refresh by hand. You can keep the list up to date without starting model reviews.

To give the diff more room, drag the divider beside the sidebar or conversation, or choose **View → Hide sidebar**. **Show sidebar** brings it back without changing [which lists are visible](pull-list.md#choose-which-lists-to-show). **View → Zoom in** and **Zoom out** resize the workspace; `Ctrl` + `0` resets zoom.

<a name="description-images"></a>

### Images in descriptions and comments

Turn off **Automatically load images in PR descriptions and comments** to load only the images you choose with **Show image**. The same setting applies to general discussion, file comments and replies. Hodges can preview PNG, JPEG, GIF and WebP images up to 5 MiB each. A relative file path opens the image at the PR's head commit. Supported GitHub image links, GitLab project uploads and Azure DevOps PR attachments can also appear inline.

When you reopen a description or comment, a preview from this session can appear while the status bar says **Checking cached images for updates…**. Hodges replaces it if the image changed, or removes it if the image is no longer in that description or comment, or it can't confirm access. Previews stay in memory, not on disk. Choose **Retry image** to try again, or **Open PR** (**Open MR** on GitLab) to view it on the provider's website.

## Repos

Select a connected repository. **Default branch for branch reviews** starts with the default reported by its provider. Choose a different branch, such as a release branch, to see what your followed branches would introduce there. This only changes comparisons in Hodges; existing PRs and MRs keep their own targets. A followed branch that becomes the comparison target is hidden from the list until you choose a different target.

Use **Repository review guidance** for context specific to this codebase, for example: “Explain whether each migration still works with the previous client release.” You can add up to 1,000 characters alongside your [general guidance](#personalise-reviews-with-additional-instructions). Neither can change Hodges' review rules or grant tools access. Both are sent to the model, so leave out secrets. Choose **Save** to apply your edits or **Cancel** to discard them.

<a name="choose-when-to-spend-a-model-call"></a>

## Review runs

All three switches start on. **Automatically review PRs and files** also applies when you open a selected branch. Turn it off to browse without sending code to the model. You can still start a review yourself.

When automatic reviews are on, two more switches control what happens after an update:

- **Review again when the latest commit changes** updates the review after a push, including when a repository refresh finds new commits on a branch you've added to the list. Turn it off to [check the new commit yourself](updates.md#find-whats-new).
- **Recheck edited titles and descriptions** checks new PR or MR wording against the reviewed code without rerunning the files or overview. It doesn't apply to branches.

Neither switch starts a separate commit review.

### How many calls run at once

**Concurrent reviews** limits how many model assessments can run at once (1–12, default 8). Manual and automatic reviews share that limit. The [status bar](review-order.md#read-the-status-bar) shows how many calls are in flight and how many are waiting.

A large file starts with one block and can work on up to four at once. Waiting calls go first. Hodges starts an extra block only if there are enough free slots for all its models plus one slot for other work. For example, with three slots and one model, a file can review two blocks in parallel. With Rubberduck, if even the first block has more models than slots, its models take turns.

Lower the limit if you're short of memory or your provider is limiting requests. Calls already running can finish. Raising the limit lets waiting work start sooner. The limit spreads calls out; it doesn't reduce their number. To make fewer calls, use fewer models or start reviews manually.

<a name="choose-the-length-and-focus"></a>

## Review style

**Review length** sets a word limit, not a target. Choose **Short** for a concise explanation of each distinct change, or **Long** if you're new to the code and want more context. Choosing a shorter explanation doesn't skip files.

| Length           | File | Small commit | Smallest overview | Largest overview |
| ---------------- | ---: | -----------: | ----------------: | ---------------: |
| Short            |  175 |          250 |               390 |              650 |
| Medium (default) |  275 |          350 |               585 |            1,000 |
| Long             |  475 |          550 |               975 |            1,500 |

For a branch, PR or MR overview, the limit grows gradually with the number of reviewed files and changed lines. A large but repetitive change can still get a short explanation.

Commit summaries get 50% more room at 8 reviewed files or 150 reviewed changed lines, and double at 25 files or 600 lines. The file limit stays the same. Length doesn't change how risk is scored or how many line notes a review can include.

### Personalise reviews with additional instructions

If you often ask the same follow-up across repositories, enter it in **Preferences → Review style → General review guidance**, then choose **Save**. For context specific to one codebase, use [Repos](#repos). For a question about just one change, use [Ask Hodges](questions.md).

- **Adapt the explanation to your experience:** “I know SQL but I'm new to this service. Explain what each changed query does for the person using the app.”
- **Security:** “When a change affects access to customer data, show where permissions are checked and explain who can read the data before and after the change.”
- **Performance:** “When a list changes, explain whether it makes one database query for the whole list or one per item. Distinguish the extra work you can see in the code from a slowdown we'd need to measure.”
- **API compatibility:** “When a public API changes, show which existing callers need to change and which can keep calling it as before.”

Guidance applies across your workspace until you edit or clear it and choose **Save**. Your model provider receives it with new reviews and chat requests, so keep secrets out of the text (up to 2,000 characters). It steers the explanation; it can't grant access or change the scoring rules.

Saving guidance doesn't start a review or rewrite existing explanations or ratings. To apply it to a branch or request you've already reviewed, start a whole review from its toolbar.

<a name="get-a-second-opinion"></a>

## Models

Choose a primary model or add [Rubberduck reviewers](models.md#get-a-second-opinion-with-rubberduck) for another opinion. Change **General review guidance** instead if you're happy with the model but want it to focus on something different across repositories.

<a name="check-or-change-your-account"></a>

## Account

Select your account in the status bar to open this tab directly. If you're signed out, the shortcut opens account setup instead.

**Test connection** asks your account's default model to explain a sample diff. It doesn't send your code or test repository access. The request may use your Copilot allowance or incur a provider charge. Choose **Cancel test** to stop it. If the connection fails partway through a reply, Hodges shows the error rather than repeating the partial answer.

Use **Reconnect GitHub** if GitHub no longer accepts your sign-in. Use **Sign out** to end the session or switch providers. Both clear saved reviews and chats. Check [which repository connections you'll keep](saved-work.md#reconnect-remove-a-repository-or-sign-out) before continuing.

<a name="record-diagnostics"></a>

## Diagnostics

To troubleshoot, turn on **Write diagnostic logs**, choose **Save**, then reproduce the problem. Turn it off and save to stop. Logging is off by default. It records actions, timing and outcomes, not credentials, prompts, diffs or replies.

On Windows, **Browse…** chooses where to put the log files. In the browser, logs go to the server console for your workspace, not to a file on your device. See [Read a diagnostic log](../diagnostics.md) to find the output and interpret it.

**Clear local review data…** stops active reviews and deletes saved reviews, conversations and cached changes for branches, PRs and MRs across all your repositories. This cannot be undone. On Windows it clears this app's review data; in the browser it clears only your current sign-in session on the host. Preferences closes without saving pending edits. Saved preferences, connections, credentials and diagnostic logs stay in place. The next time you open a change, Hodges fetches it again and follows your usual review settings.

[Guide contents](../../USERGUIDE.md)
