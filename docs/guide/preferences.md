# Make reviews work for you

A quick check on familiar code calls for a different explanation from a first visit to an unfamiliar service. Press `Ctrl` + `P` to open **Preferences**. **General** controls how you read and when reviews run. **Models** chooses who explains the change; **Account** manages the connection that pays for those requests. Use **Save** for changes to General or Models, or **Cancel** to leave them as they were.

## Refresh the list of open PRs

Under **General → Pull requests**, **Automatically refresh open PRs** is on by default. Choose a **Refresh interval** of **1, 5, 10, 20 or 30 minutes** (default **10**). The setting applies to every repository, but only the currently selected repository is checked. Turn it off to refresh manually. Refreshing reads repository status; it doesn't send changes to a model.

## Choose the length and focus

Under **General → Review length**, choose how much room the explanation gets. These are maximums, not targets:

| Length           | When to use it                                                             |      File | Small commit |  Small PR |
| ---------------- | -------------------------------------------------------------------------- | --------: | -----------: | --------: |
| Short            | You know the code and want the main effect.                                | 175 words |    250 words | 300 words |
| Medium (default) | You want the main effect and enough context to follow it.                  | 275 words |    350 words | 450 words |
| Long             | You're learning an unfamiliar path and want more room for the explanation. | 475 words |    550 words | 750 words |

Larger PRs and commits get more room at any length: 50% more at 8 reviewed files or 150 reviewed changed lines, and double at 25 files or 600 lines. The file limit stays the same. Length applies to summaries, not the scorecard or line notes; choosing Long doesn't make a change riskier.

Use **General → Review guidance** to say who the explanation is for or what to follow: “Explain what changes for callers of the old API” or “Answer in French.” Leave it blank for the usual explanation. Guidance goes with new reviews and chat requests. It doesn't rewrite saved reviews, change the scoring rules or grant new permissions. You have up to 2,000 characters; don't include secrets.

## Choose when to spend a model call

Under **General**, three switches answer different questions. All are on by default:

| Switch                                       | Leave it on if…                                                                                  | Turn it off if…                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Automatically review PRs and files**       | You want opening a PR to reuse a matching review or start one when needed.                       | You want to browse diffs before sending code to the provider. Choose **Review PR** or **Review file** yourself.                        |
| **Re-review when the PR head changes**       | When you open a PR after a push, you want reviews for the changed files and an updated overview. | You want the saved review marked out of date until you ask for a new one. This switch is only available when automatic reviews are on. |
| **Review the head commit after a PR review** | You want a second explanation of just the latest commit after the PR overview is ready.          | The whole-PR explanation is usually enough. You can still choose **Review commit** when a particular update matters.                   |

For example, to keep the overview current but skip the extra commit review, leave the first two switches on and turn off the third. **Refresh PR** still checks the repository for updates without asking a model to review. See [what happens after a push](updates.md).

Opening another PR doesn't move an ongoing PR review to it. A saved PR review stays available even if its head commit is being reviewed separately. You can also switch repositories while a review runs and switch back to follow its progress.

### How many calls run at once

**Concurrent reviews** sets how many model assessments can run at the same time (1–12, default 8). Files, PR and commit overviews, description checks and Rubberduck reviewers share the limit. It isn't a separate allowance per file or per model.

For example, with **three Rubberduck models** and a limit of **two**, at most two draft assessments can run at once, even if several files are ready. The remaining work waits for a slot. The combining pass for a file waits for its draft attempts to finish. At a limit of **one**, you still get the selected opinions; they run one at a time. At **eight**, Hodges can work on more than one file at once, but it can't start the PR overview until the file checks are done.

Lower the limit if the machine is low on memory or the provider reports too many requests. Work already running will finish. Raising it may shorten a wait, but only when there's independent work ready and the provider can handle it. It's not a spending limit: choose fewer models or start reviews manually if you want to request less work.

## Make the diff easier to read

Under **General → Theme**, choose **Dark** (the default) or **Light** for the workspace. It changes how the diff looks, not the meaning of its labels.

Outside Preferences, drag the queue or chat divider, or choose **View → Hide PR queue** to give the diff more room. **Show PR queue** brings it back. Narrow windows show one pane at a time and put additions and deletions in one column. Use **View → Zoom in** or **Zoom out** to resize text, and `Ctrl` + `0` to reset it. Theme, layout and zoom stay on this device.

## Get a second opinion

The **Models** tab has the same [primary model and Rubberduck choices](models.md) as setup. Change these if you want a different reader for the same evidence. Change **Review guidance** instead if you're happy with the model but want it to focus on something different.

## Check or change your account

Open **Account** to see which connection is in use. **Test connection** asks the default model to explain a sample diff: useful if you aren't sure the provider can reply. It doesn't send your PR or test access to the repository. It may incur a charge; **Cancel test** stops waiting for the result.

If GitHub asks you to sign in again, use **Reconnect GitHub** rather than signing out. **Sign out** is for ending the session or switching accounts or providers: it clears credentials, saved reviews and chats. Saved repository addresses remain, but you must reconnect them. See [Manage your saved work](saved-work.md) before signing out if you want to keep reading a conversation.

[Ask about specific lines](questions.md) · [Guide contents](../../USERGUIDE.md)
