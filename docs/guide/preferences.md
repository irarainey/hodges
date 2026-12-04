# Make reviews work for you

Press `Ctrl` + `P` to open **Preferences**. **Workspace** controls how PRs appear and when the list refreshes. **Review runs** controls when reviews start and how many can run at once. **Review style** sets their length and focus. Choose reviewers in **Models**, manage your connection in **Account**, or turn on logging in **Diagnostics**. You can switch panes before choosing **Save** or **Cancel**; either applies to preference edits across all panes.

## Refresh the list of open PRs

**Show PR timestamp** sets the one time shown in both the list and the PR header. Choose **Opened** (the default) or **Last updated**. If the provider doesn't report when the PR was updated, as on Azure DevOps, Hodges shows **Latest commit** with the source head's commit time instead. If neither time is available, no timestamp is shown. This choice doesn't change the list's sort order.

**Timestamp format** applies to either choice. Relative times use ten-minute intervals during the first hour: a PR opened 14 minutes ago reads **Opened less than 20 minutes ago**. After that, times appear in whole hours, then days. Choose **Date and time** for the exact local date and time instead.

**Automatically load images in PR descriptions** is on by default. Turn it off to see an image icon and a **Show image** button instead. Each button loads only that image.

Under **Workspace → List refresh**, **Automatically refresh open PRs** is on by default. Choose **1, 5, 10, 20 or 30 minutes** (default **5**) or turn it off to refresh manually. Only the selected repository is checked. You can leave list refresh on while starting reviews manually. [Catch up after a push](updates.md#find-whats-new) explains what happens to an open PR after either kind of refresh.

## Choose the length and focus

Under **Review style → Review length**, choose how much room the explanation gets. These are maximums, not targets:

| Length           | When to use it                                                             |      File | Small commit |  Small PR |
| ---------------- | -------------------------------------------------------------------------- | --------: | -----------: | --------: |
| Short            | You know the code and want the main effect.                                | 175 words |    250 words | 390 words |
| Medium (default) | You want the main effect and enough context to follow it.                  | 275 words |    350 words | 585 words |
| Long             | You're learning an unfamiliar path and want more room for the explanation. | 475 words |    550 words | 975 words |

Larger PRs and commits get more room at any length: 50% more at 8 reviewed files or 150 reviewed changed lines, and double at 25 files or 600 lines. For a large PR that means up to 780, 1,170 or 1,950 words. A PR overview can use a paragraph for a narrow change, or several paragraphs and bullets to explain distinct changes across a branch. The file limit stays the same. Length applies to summaries, not the scorecard or line notes; choosing Long doesn't make a change riskier.

Use **Review style → Review guidance** to say who the explanation is for or what to follow: “Explain what changes for callers of the old API” or “Answer in French.” Leave it blank for the usual explanation. Saving guidance keeps the ratings on an unchanged PR and doesn't start a review. Choose **Review again** in the PR toolbar to apply it to that PR. Guidance goes with new reviews and chat requests; it doesn't change the scoring rules or grant new permissions. You have up to 2,000 characters; don't include secrets.

## Choose when to spend a model call

Under **Review runs**, the automatic review switches are on by default:

| Switch                                 | Leave it on if…                                                                                                           | Turn it off if…                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Automatically review PRs and files** | You want opening a PR to reuse a matching review or start one when needed.                                                | You want to browse diffs before sending code to the provider. Choose **Review again** in the PR toolbar or on a file yourself.         |
| **Re-review when the PR head changes** | You want the review updated when you open a PR after a push or a refresh finds a new commit on it.                        | You want the saved review marked out of date until you ask for a new one. This switch is only available when automatic reviews are on. |
| **Recheck edited PR descriptions**     | You want opening or refreshing a reviewed PR to check its current wording without repeating the file reviews or overview. | You prefer to choose **Review again** on the **Description** tab yourself.                                                             |

Turning off **Automatically review PRs and files** also disables automatic description rechecks. None of these switches starts a separate commit review. To understand just the latest update, [review the head commit](updates.md#find-whats-new).

Opening another PR doesn't move an ongoing PR review to it. A saved PR review stays available even if its head commit is being reviewed separately. You can also switch repositories while a review runs and switch back to follow its progress.

### How many calls run at once

**Concurrent reviews** sets how many model assessments can run at the same time (1–12, default 8). If you request more reviews, they wait for a free slot; you don't need to submit them again. Closing or reloading the app clears that waiting list.

File reviews share the slots with PR and commit overviews, description checks and Rubberduck reviewers. At **1**, a large file's change blocks run one at a time. At **8**, up to two blocks of that file can run together, leaving room for other files. The same limit applies when combining groups of block summaries.

For example, with **three Rubberduck models** and a limit of **two**, at most two drafts can run at once. The third waits for a slot; the combining pass waits for the drafts. Lowering the limit spreads the calls out rather than reducing how many you request.

Lower the limit if the machine is low on memory or the provider reports too many requests. Calls already running will finish. Raising the limit lets a review already in progress start more pending files without waiting for the current files to finish. To request less work, choose fewer models or start reviews manually.

## Make the diff easier to read

Under **Workspace → Display**, choose **Dark** (the default) or **Light** for the workspace. It changes how the diff looks, not the meaning of its labels.

Outside Preferences, drag the divider beside the PR list or chat, or choose **View → Hide PR queue** to give the diff more room. **Show PR queue** brings the list back. In narrow windows the diff defaults to one column. Use **View → Zoom in** or **Zoom out** to resize text, and `Ctrl` + `0` to reset it. Theme, layout and zoom stay on this device.

## Get a second opinion

The **Models** tab has the same [primary model and Rubberduck choices](models.md) as setup. Change these if you want a different reader for the same evidence. Change **Review guidance** instead if you're happy with the model but want it to focus on something different.

## Check or change your account

Open **Account** to see which connection is in use. **Test connection** asks the default model to explain a sample diff: useful if you aren't sure the provider can reply. It doesn't send your PR or test access to the repository. It may incur a charge; **Cancel test** stops waiting for the result.

Use **Reconnect GitHub** to renew an existing GitHub connection. Use **Sign out** to end the session or switch providers. Both clear saved reviews and chats; [manage your saved work](saved-work.md#reconnect-remove-a-repository-or-sign-out) explains what happens to repository access in each case.

## Record diagnostics

Logging is off by default. To troubleshoot, open **Preferences → Diagnostics**, check **Write diagnostic logs**, choose **Save**, then reproduce the problem. Uncheck it and save to stop immediately.

On desktop, **Browse…** lets you choose the parent folder. The Windows default is `%USERPROFILE%\Hodges\log`. Each launch with logging enabled, or change of destination, creates a timestamped subfolder containing one file: `hodges.log`. Older sessions keep their original `main.log` and `renderer.log` files. Turning logging off doesn't delete existing files.

Each destination holds up to 32 MiB of diagnostic output and up to 128 sessions. At the limit, Hodges stops writing rather than deleting anything from your folder. Choose a new destination, or move old sessions out, select the same folder again with **Browse…**, and save.

The first line identifies the Hodges version, host (desktop or server), operating system, CPU architecture and runtime versions. On a hosted deployment, the platform is the server's, not the visitor's device. The header does not include a machine name or username.

If a PR fails to open, find the `desktop` line for `read PR details: failed` in `hodges.log`. `desktop` means the background part of Hodges that talks to providers; `desktop interface` means the window you interact with. For example, `provider=azure-devops` and `account=copilot` mean the repository is on Azure DevOps and reviews use a GitHub Copilot account. `field=commit.message` means a commit entry didn't contain the expected text; the log doesn't include the message itself.

The `#` number pairs the start and end of **one operation from one source**. It is not a PR number. `desktop #8` and `desktop interface #8` can be unrelated.

For a missing pill, `list open PRs: completed` gives counts for that page of results. Open the PR or choose **Refresh PR** to see its individual values on the host's `read PR details: completed` or `check PR status: completed` line. For example, `approvals=2 approvedByMe=no` means the tick shows `2` approvals and its tooltip says you have not approved. `unknown` is not zero; a file or approval count ending in `+` is a lower bound. On Azure DevOps, `azureReviewerList` and `azureViewerVote` distinguish an incomplete list, an unidentified account and a known vote without naming any reviewers.

To follow **one PR**, find `pr=` on its failed read and search for that entire value. It stays the same for status checks, retries, file reads, queued reviews, review execution and chat for that PR, including entries from both the interface and the host. Listing open PRs or checking your account has no `pr=` because neither belongs to one PR. The label is not a database ID and reveals neither the repository nor the PR number. Labels change with each new desktop log file; hosted labels are separate per workspace and change when the server restarts.

`code=HODGES-PR-INVALID-DETAILS` is a Hodges validation error, not an Azure DevOps or GitHub error code. For example, `exception=PullDetailError providerOperation=iteration-changes field=change.path expected=string received=null` means an Azure iteration change entry had no usable file path. The file list is rejected rather than silently dropping a change. A known runtime code such as `causeCode=ECONNRESET` is reported when available; the log doesn't invent an HTTP status or include exception messages, stack traces or provider payloads.

For a rejected Azure change entry, `changeInPage=2 changesInPage=3` means the second entry in a page of three failed. `changeType=edit,rename itemType=blob` means Azure marked it as both edited and renamed and identified it as a file object. `originalPath=present sourceServerItem=missing` means Azure supplied the old path but not the server path. For a deletion with no current path, Hodges uses the original path to read the deleted file at the base commit. For a rename, the old path cannot identify the destination. Neither path is logged. Unrecognised change or object types are not printed verbatim. To report this error, share just the host's `read PR details: failed` line after reproducing it with diagnostics enabled.

For slow reviews, compare the queue wait with `read review snapshot` and `review execution`. The review line lists selected models, model names reported during review, the commit and file counts available for that scope, the overall risk level, scored risk areas and counts of findings by kind. Cached file reviews count towards the totals. Counts can be incomplete after cancellation or if a provider list was truncated. Only recognised public model names are written; other model or deployment names appear as `custom-or-unlisted`.

An action can complete despite a failed optional read or a retried model call. `handled=feedback:repository-access:403(2)`, for example, means two optional feedback reads were denied. These entries identify the step and failure category, not the account, URL, exception text or stack trace.

In the web app, both client errors (`web`) and request failures (`server`) for your opted-in workspace go to the server console, not to files on your device. The host operator can [stream them with Docker](../local-data.md#diagnostic-logging). Both versions omit credentials, paths, prompts, diffs, answers and raw error messages.

[Ask about specific lines](questions.md) · [Guide contents](../../USERGUIDE.md)
