# Hodges user guide

Use Hodges when you need to understand a GitHub or Azure DevOps pull request (PR), especially when a coding agent has changed many files you didn't write. Start with the behaviour you care about, follow it across the changed files, and check the explanation against the diff. The review decision stays with you.

To get started, open the Hodges website or Windows app and choose **Set up Hodges** beneath the logo. If you need to start Hodges from source, see [Run locally](README.md#run-locally).

[Connect to GitHub Copilot](#connect-to-github-copilot) → [Choose a review model](#choose-a-review-model) → [Connect a repository](#connect-a-repository) → [Open a pull request](#open-a-pull-request) → [Read the results](#read-the-results)

## Connect to GitHub Copilot

In **Setup → Account connection**, choose **Sign in with GitHub**, then **Sign in**. Open the GitHub verification page shown by Hodges, enter the one-time code there and approve the connection. You don't need an API key or your own GitHub App. This signs you in to use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing); you choose which repositories Hodges can read in a later step.

**Use your own model provider instead:** Choose **Use an API key**, select OpenAI, Anthropic or Azure, and enter the base URL, default model or deployment ID, and API key. Select **Connect provider**. Calls may incur provider charges. On a hosted Hodges website, the administrator must [allow your Azure base URL](docs/hosted-deployment.md#sessions-and-provider-endpoints) before you can connect. A model provider key is not a repository token.

To check either connection, use **Preferences → Account → Test connection**. It sends a sample diff, not your PR, using the connection's default model. This also uses your Copilot allowance or provider account.

## Choose a review model

In **Setup → Review model**, keep the connection's default or choose a primary model. With GitHub, choose from your account's Copilot models. With an API key, enter a model or deployment ID from that connection. Select **Continue to repositories**.

Choose a model your team permits for the repository's contents. A single model is enough for a routine explanation. Use more than one when a second interpretation would help you investigate a trade-off, not to collect votes on whether to merge.

**Rubberduck** is optional. Add up to two other models to have them independently assess the same evidence for file reviews, PR overviews, head commits and description checks. The primary model combines their results, or the first successful reviewer does if the primary is unavailable. Temporary failures get up to three retries; successful reviewers don't repeat their work. If only one succeeds or the results can't be combined, Hodges uses the first validated review in preference order. Review details show when fewer models contributed. Follow-up questions go to the model recorded on the report, not the whole panel. You can change this later in **Preferences → Models**.

## Connect a repository

Enter the repository's HTTPS URL in **Setup → Repositories**. Hodges detects the service. **Grant read access only:** no feature requires a repository token with write access.

| Source                | Repository URL                                               | Access to grant                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub                | `https://github.com/owner/repository`                        | Use your GitHub sign-in if both your account and the Hodges GitHub App can read this repository. Otherwise use a fine-grained token restricted to it. **Pull requests: Read-only** is enough for PR diffs. For private repositories, also grant **Contents: Read-only** for head-commit reviews, full branch comparisons and whole-file context. |
| Azure DevOps Services | `https://dev.azure.com/organisation/project/_git/repository` | Enter a personal access token with **Code: Read** separately from the URL. The HTTPS clone URL with `organisation@dev.azure.com` also works.                                                                                                                                                                                                     |

Select **Connect repository** to check access and save the address. Add another repository or select **Open workspace**. If you're still connected and have a saved repository, Hodges opens the workspace on your next launch.

### If GitHub sign-in works but repository access fails

Signing in to Copilot does not install Hodges on a repository. GitHub may return **404** for a private repository rather than disclose that it exists.

1. In Setup, enter the URL and select **Manage repository access on GitHub**. Choose the owner and repository, then install the app or update its repository selection. An organisation owner may need to approve the installation or a permission update.
2. Make sure your signed-in account can also read the repository. If your organisation uses SAML SSO, [start an SSO session before reauthorising the app](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user).
3. Return to Hodges and retry **Connect repository**. If installation isn't possible, choose **Use a separate repository token** and enter a fine-grained token with the read permissions above. This does not change your Copilot sign-in.

## Open a pull request

**Before opening your first PR:** Automatic reviews are on by default. To browse without sending code to your model provider, turn off **Preferences → General → Automatically review PRs and files** first. A review sends paths, file changes (including documents), and the PR title and description. File reviews can include unchanged text from the same file and related source excerpts to check a serious finding. The overview can include text from reviewed files. A head-commit review also sends that commit's message and changes. Manual reviews use the same evidence rules.

If that material contains credentials or sensitive customer data, leave model reviews off and inspect the diff yourself. Don't paste those details into a follow-up question either.

Choose a repository in the workspace. Its queue lists open PRs in the order GitHub or Azure DevOps returns them, not by risk or assigned reviewer. Each card shows the merge target, commits ahead (**↑**) and behind (**↓**), and the last completed rating if available. A dash means the count is unknown, not zero; hover over the card for details. With only pull request access on a private GitHub repository, Hodges shows the counts it can verify from the PR's commits.

Open a PR to see its details. If automatic reviews are off, select **Review PR** in **Overview** or on the queue card when you're ready. Both show **Review again** after a completed review and **Retry review** after a failure. These actions ask Hodges for an explanation; they do not submit a review to GitHub or Azure DevOps.

**Refreshing is not reviewing.** The queue does not poll. Use **Refresh PR** beside one PR or **Refresh all pull requests** beside the repository picker. Refresh updates counts and details, reports new or changed PRs and removes closed ones without starting a model review. Hover over a card to see what changed on refresh. The refresh notice closes after five seconds or when you select **X**; errors stay visible.

## Read the results

Hodges explains the changed files first, then uses those reviews to write the overview. The checks run whichever tab you have open. You don't have to read in that order.

Here's a [Human-First Engineering](https://humanfirstengineering.dev/framework) way to read a large PR. Suppose a coding agent changed the editor, storage layer and tests, and the description says a failed save now keeps the user's draft:

1. **Start with your expectation.** What should happen to the draft if the save times out? Read the description and the changed lines in **Files** before comparing your answer with **Overview**.
2. **Check the explanation.** Trace one save from the editor into storage and back. When storage returns an error, does the editor still clear the draft? Use **Explain these lines** if a step is unfamiliar. If the relevant caller or test isn't in the supplied diff, open the repository to check it; another model's agreement isn't that evidence.
3. **Make your own decision.** A typo may need only a quick read. For possible data loss, check the failure case with a test before relying on the claim. If something still doesn't add up, ask the author why the change works. Write any PR comment in your own words.

### Overview: understand the change

Read **Overview** for the purpose of the PR, how its changes fit together and what unresolved findings mean. Check the coverage beneath the review: Hodges reports unavailable diffs, shortened PR text and when it omitted evidence on a large PR. Expand **Risk by area** to see how individual scores contributed. A design choice can be worth explaining without being a defect.

The **Description** badge compares the PR title and description with the overview and reviewed file summaries. **Clear**, **Good**, **Misleading** and **Incorrect** describe that text, not the risk of the change. This check can run alongside the head-commit review.

### Files: follow a finding to the diff

**Files** shows ratings as they become available. Its tab displays the highest file rating. The list groups files into **Code**, **Configuration** and **Documentation**, with higher risks first within each group. Images (including SVGs), data files (`.csv`, `.tsv`, `.avro`, `.parquet`) and PDFs are listed separately and excluded from file, commit and PR reviews. If every file is excluded, no model review runs and the result is unrated.

Expand a file to read its explanation alongside the diff. Choose **Risk by area** for each area's score out of four and its reason, then switch back to **Diff** to check the evidence. Neither action calls the model. Hover over or focus a file header to copy its path. Use the arrows in the file review toolbar to open the previous or next _reviewed file_; files without reviews are skipped. Hodges preloads nearby diffs without calling the model.

**Local review notes** point to the lines behind Risky or Dangerous findings. Jump to the first note from the top of the diff; the arrows _on the note_ move between findings in that file. A replacement is annotated on the added line. A note on a deletion explains what breaks because the line is gone, not a defect in code that no longer runs. A file without serious findings has no notes. The usual limit is three, or four if each scorecard area has a distinct serious finding. You can copy a note or the summary of a file, PR or commit review. Notes stay in Hodges unless you choose to share them.

### Commits: check the latest update

By default, Hodges reviews the current head commit against its first parent after generating the overview. Open **Commits** and expand the head to read its latest rating. To make this manual, turn off **Preferences → General → Review the head commit after a PR review**, then choose **Review commit** when needed. Earlier assessments appear in each commit's **Review history**; they do not determine the current rating.

### Interpret a rating

| Score | Rating    | What it means                                                                                    |
| ----- | --------- | ------------------------------------------------------------------------------------------------ |
| 0     | OK        | No added risk was found. Correcting a typo can be OK.                                            |
| 1     | Low       | A regression is easy to recover from, such as a stale preview that clears on refresh.            |
| 2     | Medium    | A task can be disrupted, but there's a practical workaround.                                     |
| 3     | Risky     | An important task can fail without a practical workaround, or recovery takes substantial effort. |
| 4     | Dangerous | The change creates a credible risk of severe harm, such as permanent data loss.                  |

**Not scored** means there isn't enough evidence for one area. A gap does not raise or lower the score. **Not rated** means there is no overall rating; read the explanation for missing evidence or an unconfirmed serious risk. **Not reviewed** means there's no current review for this model and length. **OK** is not a recommendation to merge.

Hodges scores what the diff changes, not pre-existing problems in the whole file. For edits and renames it uses the resulting file when available. Before reporting a Risky or Dangerous file finding, a fresh review tries to disprove it using the diff and up to three related excerpts at the reviewed commit. Those can be changed callers, tests or directly imported local modules. This isn't a repository-wide search, and missing context is not proof of harm.

| Content                          | What to look for                                                                | Areas and weights                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Code                             | Follow an input, call or state change to the result a caller sees.              | Correctness and reliability 40%, security 25%, design and maintainability 20%, performance and resources 15%.       |
| Documentation                    | Follow the reader's task. Is the resulting guidance safe, complete and clear?   | Safety of guidance 40%, completeness and consistency 35%, clarity 25%.                                              |
| Configuration                    | Follow a setting to its consumer. Does the declared value actually take effect? | Validity and effective settings 30%, access and exposure 30%, consumer compatibility 25%, rollout and recovery 15%. |
| Mixed or incomplete PR or commit | Follow the combined change across files rather than averaging their ratings.    | End-to-end behaviour 35%, agreement across files 25%, safety and access 25%, rollout and recovery 15%.              |

Code includes application source, styles, shell, PowerShell and batch scripts, and build scripts such as `CMakeLists.txt` and `Makefile`. JVM `.class` files are grouped with code even when no text diff is available. Documents include Markdown, README files, text and logs. Configuration includes Dockerfiles, Compose and workflow YAML, ignore files, manifests, `requirements.txt` and lockfiles. Unrecognised names or extensions default to Configuration. A PR or commit containing only one category uses that scorecard.

A wording preference isn't a regression. Documentation clarity and completeness issues rate at most Medium. A Risky or Dangerous document finding needs a concrete safety consequence, such as a changed recovery procedure that can lose the reader's only backup. Old and replacement wording aren't conflicting instructions. Hodges doesn't verify external facts.

Hodges weights the scored areas and rounds their average to the nearest level. A real regression never rounds down to OK, and a 3 or 4 in any area sets a minimum overall rating of Risky or Dangerous. A clear guide cannot average away an instruction that loses data.

A PR cannot rate higher than its highest-rated file, but the combined changes can resolve a concern. For a commit, the reviewer checks a serious file finding's location, consequence and surrounding lines against the rest of the commit. A confirmed finding sets a minimum: a Risky finding can become Dangerous if a change in another file makes the harm worse. If the reviewer can't substantiate the risk, the commit stays unrated with an explanation. Without a serious finding, the usual file ceiling applies.

## Ask follow-up questions

Choose **Ask Hodges** on a PR, file or commit report. Try a question you can check: “I think the draft survives because the error path returns early. Which changed lines support or contradict that?” The reply streams beside the review, or below it in a narrow pane. Chat uses the review, the changes it assessed and available file context. It doesn't scan the rest of the repository, run tests, edit code, post comments or change the rating.

For a question about specific lines, right-click one line in **Files**, or drag across rows and right-click the selection. Highlighting alone sends nothing. Choosing **Explain these lines** sends the selected lines and nearby diff context to the primary model, even without a file review. The reply uses **Before** or **After** line numbers. If the conversation already has an answer, Hodges reopens it without another model call.

Select the speech bubble on a file row to reopen its review and saved conversation together. **Current conversations** includes discussions on current reviews and line explanations for the current PR revision. If Hodges reuses an unchanged file review, its discussion stays current. **Outdated conversations** are still readable, but their answers may no longer apply. Reading saved exchanges makes no model call; sending a follow-up shares your question, recent turns and saved evidence with the model used for that conversation. Older reviews may have less source context.

## Comment on selected lines

Hodges can't post comments. Click a line's comment icon or right-click and choose **Comment on PR** to open the PR in your browser. For a range, drag across the code or gutter first, then use either action on a highlighted row. The range stays selected in Hodges; select other lines to replace it or press **Escape** with focus in the diff to clear it.

- **GitHub:** The PR diff opens with the range highlighted. In a unified diff, a mixed selection targets surviving **After** lines; a removed-only selection targets **Before** lines. Use GitHub's inline comment control to write and post.
- **Azure DevOps:** The PR opens to the file in **Files**. An **After** range includes line numbers. If a **Before** range can't map to surviving lines, the file opens without line numbers. Select the lines on the website if needed, then use its comment bubble.

If you post, the website uses your browser sign-in and repository permissions, including any [Microsoft Entra Conditional Access policies](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/conditional-access-policies). Opening the link grants Hodges no additional permissions.

## Revisit or rerun a review

Hodges saves a completed PR review with its head commit. Reopening the same head restores the review. If the head has changed, Hodges reviews new or changed files and rebuilds the overview, reusing finished file reviews and chats when the evidence and settings still match. This can reuse files even if the previous overview never finished. To decide when to rerun, turn off **Preferences → General → Re-review when the PR head changes**, or turn off automatic reviews altogether.

On a changed head, earlier file ratings show as previous reviews until checked. The overview reports how many file reviews were reused and how many ran again. Line notes appear only on a matching diff. The commit history is kept, but the commit tab has no current rating until a new head review succeeds. Hodges still checks repository access and lists only files and commits in the open PR. Interrupted jobs do not resume.

**Review again** on a completed PR with the same head reruns the file assessments and generates a new overview; these are new model calls, not a refresh. On a file, **Review again** reassesses that file and marks the overview out of date. Automatic reviews update it; in manual mode select **Review PR** when ready. **Retry review** tries again after a failure. Manually restarting a review closes the expanded file review and diff for that PR.

## Preferences and workspace

Press `Ctrl` + `P` for **Preferences**. Under **General**, set the theme, automatic reviews, review length and **Concurrent reviews** (1–12, default 8). PR, file, commit and Rubberduck reviews share that limit. Lower it if memory is tight or the provider throttles requests; work already running finishes. Select **Save** to apply changes or **Cancel** to discard them.

| Review length    | File review     | Small commit review | Small PR overview |
| ---------------- | --------------- | ------------------- | ----------------- |
| Short            | Up to 96 words  | Up to 156 words     | Up to 192 words   |
| Medium (default) | Up to 168 words | Up to 240 words     | Up to 300 words   |
| Long             | Up to 240 words | Up to 360 words     | Up to 456 words   |

These are ceilings for the two summary paragraphs, not targets. For PR and commit overviews they grow by half at 8 reviewed files or 150 visible changed lines, and double at 25 files or 600 lines. A commit's budget depends on its own changes. Size is measured before condensation and excludes unavailable diffs. Scorecards and notes are separate. API-key reviews also set an output-token limit. Both sign-in modes allow one format correction; invalid responses aren't saved as file reviews.

In **General → Review guidance**, you can ask for a focus such as compatibility or a simpler explanation. The saved text (up to 2,000 characters) goes to your model with review and chat requests. Don't include secrets. Guidance cannot grant tools, replace the review rules or rewrite existing reviews and conversations.

Drag the queue or chat divider to resize it. **View → Hide PR queue** makes more room without closing the review or chat; **Show PR queue** restores it. Narrow windows show one pane at a time and default to the unified diff. You can scroll the diff and chat independently or switch files without closing chat.

Use **View → Zoom in** (`Ctrl` + `+`) or **Zoom out** (`Ctrl` + `-`). When zoom differs from 100%, click the status bar percentage or press `Ctrl` + `0` to reset. Layout and zoom are saved on this device. Desktop also remembers the window size and position. Use **Help → About Hodges** on desktop or **About Hodges** in the browser toolbar. **File → Exit** or `Ctrl` + `E` exits the desktop app.

## Manage access and saved data

**Troubleshooting:** In the browser, open developer tools and look in **Console** for the failed action. For the Windows desktop app, check `logs\activity.log` in the app's user-data folder (normally `%APPDATA%\hodges` outside the Store package). It keeps the current log and one previous file, about 1 MiB each. For a website or Docker instance, the operator can also check the [server logs](docs/hosted-deployment.md#startup-and-activity-logs). Share the action, time and outcome when reporting a problem; don't share tokens, sign-in codes or your browser's network trace.

- **Reconnect GitHub:** Hodges renews your sign-in when GitHub gives it a refresh token. If GitHub rejects the sign-in, choose **Preferences → Account → Reconnect GitHub** and approve the new code. You needn't sign out or add repositories again.
- **Remove a repository:** Use the trash button beside the repository picker or in **Setup → Saved repositories**. This clears its saved address, access and cached data from Hodges, not the remote repository. Removing the last one returns you to Setup.
- **Sign out:** **Preferences → Account → Sign out** clears credentials and cached reviews and conversations. After signing out or after a hosted session expires, sign in again and reconnect the repositories you want to use.

On desktop, reviews and completed exchanges are stored in `hodges.sqlite` in the app's user-data directory; credentials stay in the OS-protected vault. Desktop cache entries last up to 90 days and may be evicted for space. The hosted service needs a persistent [data directory](docs/hosted-deployment.md#sessions-and-provider-endpoints); only the same browser session can restore that data within its original one-hour lifetime. The database can contain private source and review text: protect the directory and its backups.

Saved repository addresses, model choices, review length, concurrency and automatic-review settings survive sign-out. A saved address never grants access. Desktop keeps these preferences in its app profile; the website uses a separate preferences cookie for each browser, not an account-wide profile. Existing device settings are imported once. Theme and layout stay on the device.
