<p align="center">
  <img src="images/logo-200.png" alt="Hodges logo">
</p>

# Hodges

**Hodges is a PR understanding tool, not a PR review tool.** It helps you read a GitHub or Azure DevOps pull request (PR): what changed, how the changed files fit together, and what someone using the software would notice. Its explanations and risk ratings point you to lines worth reading. They are not a verdict on whether to merge.

> **Read-only. Hodges cannot change your repository.** It needs only read permissions to explain a PR. It cannot edit files, push commits, post comments, approve a PR or merge it.
>
> **Highlight in Hodges, comment on the PR.** Drag across the lines you want to discuss, then click the comment icon beside the selection. Hodges [opens the PR diff on GitHub or Azure DevOps](#comment-on-selected-lines), where you can write and post the comment using your own account.

## Why the name?

During the Second World War, Britain's Air Raid Precautions (ARP) wardens each looked after a patch of streets. On a blackout patrol, a warden who spotted light escaping around a curtain could point out the exact window and explain why it mattered. The name is an affectionate nod to Warden Hodges in _Dad's Army_; this project has no connection to the programme or its rights holders.

In a review, your patch is the change in front of you. A hundred renamed imports might need a sentence of explanation and no warning. One line that lets a failed save erase someone's draft deserves a closer look. Hodges shows you that line and explains the consequence. If it finds nothing worth flagging, it says so.

That's the [Human-First Engineering](https://humanfirstengineering.dev/) idea: use the tool to understand the change, not to outsource your judgement. When a coding agent opens a PR that changes dozens of files, Hodges helps you follow the behaviour across those files and find the lines worth reading yourself. You decide what to raise and whether to merge. Hodges doesn't draft or post PR comments, approve, merge or vote.

## Getting started

Open your Hodges website or Windows app and choose **Setup** beneath the logo. To run it from source instead, see [Run locally](#run-locally).

1. **Account connection.** Choose **Sign in with GitHub** to use your Copilot plan. Select **Sign in**, open GitHub and enter the one-time code there. Or choose **Use an API key**, enter your OpenAI, Anthropic or Azure provider details (base URL, default model or deployment ID, and key), then select **Connect provider**. Model calls use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing) or may incur provider charges.
2. **Review model.** Keep the connection's default, choose one model, or select up to three for Rubberduck. With GitHub, choose from your account's Copilot models. With an API key, enter model or deployment IDs from that connection. Select **Continue to repositories**.
3. **Repositories.** Enter the HTTPS repository URL. Hodges detects GitHub or Azure DevOps and asks for a repository token if needed. Select **Connect repository** to check read access and save the address. Add another repository or select **Open workspace**.

Using an Azure model on a hosted Hodges website? Its administrator must [allow your Azure base URL](docs/hosted-deployment.md#sessions-and-provider-endpoints) before you can connect.

Grant only the read permissions below. No Hodges feature needs a repository token with write access.

| Source                | Repository URL                                               | Read access                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                | `https://github.com/owner/repository`                        | **Pull requests: Read-only** is enough for PR diffs. For private repositories, also grant **Contents: Read-only** for the default head-commit review, full branch comparisons and whole-file context. Use your GitHub sign-in if your account and the Hodges GitHub App both have access; otherwise use a fine-grained token restricted to this repository. |
| Azure DevOps Services | `https://dev.azure.com/organisation/project/_git/repository` | Use a personal access token with **Code: Read**. The HTTPS clone URL with `organisation@dev.azure.com` also works. Enter the token separately.                                                                                                                                                                                                              |

If you're still connected and have a saved repository, Hodges opens the workspace on your next launch.

### If GitHub sign-in works but repository access fails

Signing in connects your Copilot account; it doesn't install Hodges on a repository. This matters for private repositories, where GitHub may return **404** rather than disclose that the repository exists.

1. In Setup, enter the GitHub repository URL and select **Manage repository access on GitHub**. Choose the account or organisation that owns the repository and select the repository. Install the app or update its repository selection. An organisation owner may need to approve the installation or a permission update.
2. Make sure your signed-in account can read the repository too. If your organisation uses SAML SSO, [start an SSO session before reauthorising the app](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user).
3. Return to Hodges and retry **Connect repository**. If installation isn't possible, select **Use a separate repository token** and use the GitHub token described above. This doesn't change your Copilot sign-in.

Users do not need to register a GitHub App. If you publish a build or host an instance with your own registration, follow the [GitHub App publisher guide](docs/github-app.md).

## Understanding a pull request

Choose a repository to see its open PRs in the order returned by GitHub or Azure DevOps. Each card shows the merge target, **↑** commits ahead of it and **↓** commits behind it. Counts update when the queue loads or you refresh. A dash means the count is unknown, not zero; hover over the card for details. On private GitHub repositories, **Contents: Read-only** allows a full comparison. With only pull request access, Hodges shows the counts it can verify from the PR’s commits.

The queue isn't filtered by assigned reviewer or sorted by risk. Each card shows the last completed PR rating, if there is one. Select **Review** to generate or refresh Hodges' explanation. This button doesn't submit a review to GitHub or Azure DevOps. A spinner inside the button shows when work is in progress; the last rating stays in place.

**Before opening your first PR:** Automatic reviews are on by default. Opening a PR for review sends file changes (including document text), paths, and the PR title and description to your model provider. File reviews can include unchanged text from the same file and excerpts from related files, including unchanged dependencies, to check a serious finding. The overview can include text from reviewed files. The optional head-commit review also sends that commit's message and changes. To browse without sending this material, turn off **Automatically review PRs and files** in **Preferences → General** first. Manual file reviews use the same evidence rules.

Hodges reviews changes like a pair programmer: it explains what changes, how the pieces fit together, and why that matters. For example, instead of just calling a number “magic”, it explains what that number controls and why its meaning is hard to see. A design choice can be worth explaining without being a defect. Chat uses the same approach for follow-up questions.

Hodges scores the diff, not the whole file. For edits and renames, it uses the resulting file when available. Before publishing a Risky or Dangerous finding, a fresh review tries to disprove it using the diff and up to three related source excerpts at the reviewed commit. These can include changed callers, tests or directly imported local modules. This is not a repository-wide reference search. Missing context is not proof of harm. On private GitHub repositories, source reads need **Contents: Read-only**. Deletions are assessed for what was lost, not defects in code that no longer runs.

A PR review runs in this order, whichever tab you have open:

1. Hodges explains the changed files. **Files** shows their diffs and ratings as they become available; its tab shows the highest file rating.
2. **Overview** explains the purpose of the PR, how its changes fit together and what any unresolved Risky or Dangerous findings mean. On large PRs, Hodges reports which evidence it left out.
3. Hodges checks the title and description against the overview and reviewed file summaries. The **Description** badge shows **Clear**, **Good**, **Misleading** or **Incorrect**; it does not change the risk rating. By default, Hodges also reviews the head commit against its first parent. These two checks can run in parallel.

The **Commits** tab shows the latest completed rating for the current head. To skip its automatic review, turn off **Preferences → General → Review the head commit after a PR review**. You can still expand the head and select **Review commit**. Earlier assessments are in each commit's **Review history**; they don't affect the current review.

Hodges chooses the questions it asks by the kind of file. A command in a guide matters because someone may follow it; the same command in a workflow matters because a particular trigger can run it.

| Content                                                                                     | What the review explains                                                                                  | Areas and weights                                                                                                   |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Code (`.py`, `.ts`, `.js`, `.html`, `.css`, `.sass`, `.php`, `.cpp`, `.vue`, build scripts) | Follow an input, call or state change to the result a caller sees.                                        | Correctness and reliability 40%, security 25%, design and maintainability 20%, performance and resources 15%.       |
| Documents (`.md`, `.txt`, README)                                                           | Follow the reader's task and explain what changes for them.                                               | Safety of guidance 40%, completeness and consistency 35%, clarity 25%.                                              |
| Configuration (`.json`, `.yml`, `.yaml`, `.ini`, `.toml`, env files, dependency manifests)  | Trace a setting to its consumer, including the difference between a declared value and what takes effect. | Validity and effective settings 30%, access and exposure 30%, consumer compatibility 25%, rollout and recovery 15%. |

Java (`.java`), Kotlin (`.kt`), C# (`.cs`), Visual Basic (`.vb`), VBScript (`.vbs`), Go (`.go`), Rust (`.rs`), Ruby (`.rb`), Swift (`.swift`) and SQL (`.sql`) files use the code scorecard. Compiled JVM bytecode (`.class`) is grouped under Code even when no text diff is available. Shell (`.sh`), PowerShell (`.ps1`) and batch (`.bat`) scripts are also code, including when they configure a build or deployment.

Document reviews assess the guidance a reader will actually see. A wording preference isn't a regression; clarity and completeness issues rate at most Medium. Risky and Dangerous are reserved for concrete safety consequences, such as a changed recovery procedure that can lose the reader's only backup. Old and replacement wording aren't conflicting instructions. Hodges doesn't try to verify external facts.

Dockerfiles, Containerfiles and Docker Compose YAML files are configuration, including variants such as `Dockerfile.prod`, `worker.Dockerfile` and `docker-compose.override.yml`. Ignore files such as `.dockerignore` and `.gitignore` are configuration, as are `.npmrc`, TOML files (including `pyproject.toml`) and lockfiles such as `uv.lock` and `bun.lock`. A machine-read `requirements.txt` is configuration; `CMakeLists.txt` and `Makefile` are build scripts. Files without a recognised name or extension default to Configuration, including `VERSION`, `*.local` and `*.example`. Logs (`*.log`) are Documentation. A PR or commit containing only one category uses that scorecard. For a mixed or incomplete list, Hodges follows the combined change: end-to-end behaviour (35%), agreement across files (25%), safety and access (25%), and rollout and recovery (15%). It does not average file ratings. For large PRs, the overall review uses selected file evidence and tells you when details are omitted. The individual reviews remain available in **Files**.

The **Files** tab groups reviewable changes into **Code**, **Configuration**, then **Documentation**, with the highest-rated risks first within each group. Images (including SVGs), data files (`.csv`, `.tsv`, `.avro`, `.parquet`) and PDFs are listed separately. Hodges skips them in file, commit and PR reviews. If every listed file is excluded, no model review runs and the result is unrated.

Expand a file to read what changed, or hover over its header (or focus it with the keyboard) to copy its path. **Local review notes** mark Risky and Dangerous findings. Jump to the first note from the top of the diff, then use the arrows on each note to move through the file. A note on a replacement points to the added line. A note on a removed line is about what breaks without it, not a defect in the old text. A file without serious findings has no notes. The usual limit is three; if all four scorecard areas have distinct serious findings, each gets a note. Notes stay in Hodges. You can copy a note or an entire PR, file or commit report.

Select **Risk by area** to see each area's score out of four and its reason, or switch back to **Diff** to check the evidence. Neither action makes a model call. In the PR review, expand **Risk by area** to see the same meters.

Each area is scored on the same consequence scale:

| Score | Rating    | What it means                                                                                  |
| ----- | --------- | ---------------------------------------------------------------------------------------------- |
| 0     | OK        | No added risk was found. Correcting a typo can be OK.                                          |
| 1     | Low       | A real regression is easy to recover from, such as a stale preview that clears on refresh.     |
| 2     | Medium    | A task can be disrupted, but there's a practical workaround.                                   |
| 3     | Risky     | An important task can fail with no practical workaround, or recovery takes substantial effort. |
| 4     | Dangerous | The change creates a credible risk of severe harm, such as permanent data loss.                |

Hodges weights only the scored areas and rounds their average to the nearest level. A real regression never rounds down to OK, and a 3 or 4 in any area always sets the overall rating to at least that level. A clear guide cannot average away an instruction that loses data. Expand an area to see its reason and weight; the explanation and the diff are there for you to check. OK is not a recommendation to merge.

A PR cannot rate higher than its highest-rated file, and it can rate lower when the combined changes resolve a concern. A commit is assessed against its first parent. If a file in that diff has a serious finding, the commit reviewer receives its location, consequence and surrounding lines, and checks it against the commit’s other changes. A confirmed finding sets a **minimum**, not a fixed rating: a Risky finding can become Dangerous if another change makes the harm more severe. If the reviewer cannot substantiate the serious risk, it must explain why and leave the commit unrated rather than copy the file score or silently lower it. Without a serious finding, the usual file ceiling applies.

**Not scored** means there isn't enough evidence for that area. Open **Risk by area** to see which areas were assessed. The PR report gives coverage details beneath the review, including unavailable diffs and shortened PR text. A gap does not raise or lower the score. If no area can be scored, the result is **Not rated**. **Not reviewed** means there's no current review for this model and length.

**Review again** on a completed PR review with the same head commit reruns the file assessments **and** generates a new overview. It makes new model calls, not just a page refresh. On a file, **Review again** reassesses that file and marks the overview out of date. Automatic reviews update it; in manual mode, choose **Review PR** when you're ready. **Retry review** tries again after a failure.

Use the arrows in a file review’s toolbar to move to the previous or next reviewed file in the list. Hodges closes the current file, expands the destination review and scrolls it into view. Files without a review are skipped. When you open a PR, Hodges starts loading the first few diffs in the background, even on Overview. As you navigate, it preloads nearby reviewed files for the same revision. Preloading does not call the model.

Hodges saves each completed PR review with its head commit. When you reopen the PR, Hodges checks the provider’s current head. If it matches, the saved review stays in place and you can re-run it manually. If it differs, Hodges reviews new or changed files and rebuilds the overview from all current file reviews. Unchanged files keep their reviews and chats when the evidence and review settings still match. Turn off **Preferences → General → Re-review when the PR head changes** to keep the saved report with an **out of date** note until you run the review manually. Turning off automatic reviews also prevents this re-review. Refreshing the queue alone does not start reviews.

When the head changes, saved file ratings stay visible as previous reviews until Hodges checks their evidence. The overview says how many file reviews were reused and how many files were reviewed this time. Finished file reviews can be reused even if the previous overview never finished. The commit audit history is kept, and the commit tab rating stays empty until a new head review succeeds. Line notes appear only on a matching diff. Hodges still checks repository access and lists only files and commits in the open PR. In-progress jobs do not resume.

**Follow-up questions.** Open chat on a PR, file, or commit review to ask questions such as “Why was this rated risky?” or “What would a user notice?” Replies appear as the model writes them. Hodges answers in plain language using that review, the changes it assessed, and available file context. It distinguishes possible effects from facts it can verify. It does not scan the rest of the repository, edit code, post comments, or change ratings.

**Explain these lines.** In **Files**, right-click a line or drag across several rows and right-click the selection. Selecting lines alone sends nothing. Choosing **Explain these lines** for a new conversation immediately sends an explanation request, the selected lines and nearby diff context to your primary model. No file review is needed. The answer refers to Before or After line numbers, and you can ask follow-up questions. If that conversation already has an answer, Hodges reopens it without another model call.

Choose **Ask Hodges** to open chat beside the review, or below it in a narrow pane. Once a current file review has a saved exchange, a speech bubble appears on its file row. Select it to reopen the review and its conversation together. Drag the divider to resize chat, or collapse the pull request queue for more reading space. You can scroll the diff and conversation independently or switch files without closing chat.

**Current conversations** includes discussions attached to current reviews and line explanations for the current PR revision. When a new commit reuses an unchanged file review, its review conversation stays current. Expand **Outdated conversations** to read earlier discussions; their answers may no longer apply. Reading a saved conversation makes no model call. Sending a follow-up shares your question, recent turns and saved evidence with the model used for that conversation. Completed exchanges are saved in SQLite under the same access and retention rules as reviews. Reviews saved before chat was introduced may have less source context.

Desktop stores `hodges.sqlite` in the app’s user-data directory; credentials remain in the OS-protected vault. Desktop cache entries last up to 90 days and older entries can be evicted for space. The hosted service needs a persistent [data directory](docs/hosted-deployment.md#sessions-and-provider-endpoints); only the same browser session can restore its data, within its original one-hour lifetime. Removing a repository clears its cached data, and signing out clears the session’s cache. The database can contain private source and review text: protect the directory and its backups.

The saved repository addresses, per-provider model choices, review length, concurrency and automatic-review settings also live in SQLite. They survive sign-out, but a saved address never grants access. Desktop keeps these settings in its app profile; the website uses a separate preferences cookie for each browser, not an account-wide profile. Existing device settings are imported once. Theme and layout stay on the device.

**Refreshing is not reviewing.** The queue loads when you select a repository; it doesn't poll. Use **Refresh PR** beside a PR, or **Refresh all pull requests** beside the repository picker. Refresh reports new or changed PRs, removes closed ones and updates the selected PR's details without starting a model review. The result closes after five seconds, or you can close it with the **X**. Hover over a card to see whether its PR changed on refresh. Refresh errors stay visible so you can act on them.

### Preferences and workspace

In **Preferences → General**, choose the theme, automatic reviews, review length and **Concurrent reviews** (1–12, default 8). PR, file and commit reviews share that limit. A saved limit still applies. Lower it if memory is tight or the provider throttles requests; work already running finishes. Select **Save** to apply changes or **Cancel** to discard them.

| Review length    | File review     | Small commit review | Small PR overview |
| ---------------- | --------------- | ------------------- | ----------------- |
| Short            | Up to 96 words  | Up to 156 words     | Up to 192 words   |
| Medium (default) | Up to 168 words | Up to 240 words     | Up to 300 words   |
| Long             | Up to 240 words | Up to 360 words     | Up to 456 words   |

These limits cover both paragraphs together. For both PR and commit overviews, the limit grows by half at 8 reviewed files or 150 visible changed lines, and doubles at 25 files or 600 lines. On Medium, that gives a PR overview up to 300, 450 or 600 words. A commit's budget depends on its own changes, not the size of the surrounding PR. The size is measured before file details are condensed; unavailable diffs don't count. These are ceilings, not targets: a mechanical rename can still be brief. Scorecards and line notes are separate. API-key reviews set an output-token limit on the provider request. Both sign-in modes validate the response and allow one format correction. Invalid responses are not saved as file reviews.

- **Rubberduck:** Open **Preferences → Models** from the status bar. The primary model reviews on its own by default. Under **Rubberduck**, add up to two other models. Each independently reviews the same evidence for files, PR overviews, head commits and description checks. The primary model combines the results, or the first successful reviewer does if the primary is unavailable. Temporary failures get up to three retries; successful reviewers do not repeat their work. If only one review succeeds or the results cannot be combined, Hodges uses the first validated review in preference order. Review details show when fewer models contributed. Calls share the configured concurrency limit. Follow-up questions go to the model recorded on the report, which may be a fallback reviewer, not the whole panel.
- **Test the connection:** Under **Preferences → Account**, **Test connection** sends a sample diff, not your PR. It uses the connection's default model, not the review override, and may use your Copilot allowance or incur API charges.
- **Reconnect GitHub:** Hodges renews expiring device sign-ins automatically when GitHub supplies a refresh token. If GitHub rejects your sign-in, including one saved by an older version, open **Preferences → Account → Reconnect GitHub** and approve the new code. You don’t need to sign out or add your repositories again.
- **Sign out:** Under **Preferences → Account**, **Sign out** clears your credentials and reviews. After signing out or when a hosted session expires, sign in again and reconnect the repositories you want to use.
- **Remove a repository:** Use the trash button beside the repository picker or under **Setup → Saved repositories**. This removes its address and access from Hodges, not the remote repository. Removing the last one returns you to Setup, where you can revisit **Account connection** or **Review model**.

Drag the queue divider to resize it; Hodges remembers the width. In the workspace, use **View → Hide PR panel** or **Show PR panel** without closing the current review or chat. Narrow windows show one pane at a time and default to the unified diff. Use **File → Exit** or **Help → About Hodges** on desktop, or **About Hodges** in the browser toolbar. Desktop also remembers the window's size and position.

Press `Ctrl` + `P` to open **Preferences**. In the desktop app, `Ctrl` + `E` exits Hodges.

Use **View → Zoom in** (`Ctrl` + `+`) or **Zoom out** (`Ctrl` + `-`) to resize the whole UI. When zoom differs from 100%, the status bar shows zoom controls. Click the percentage or press `Ctrl` + `0` to reset. Zoom is saved on this device.

## Comment on selected lines

For a single line, click its comment icon or right-click and choose **Add Comment**. For a range, drag across rows in the code or gutter and release. This only highlights the rows in Hodges. When you're ready, use either action on a highlighted row to open the PR in your browser. The range stays highlighted in Hodges while you use the website or ask for an explanation. Select other lines to replace it, or press Escape with focus in the diff to clear it.

- **GitHub:** The PR diff opens with the selected range highlighted. In a unified diff, a mixed selection targets the surviving lines on the **After** side; a removed-only selection targets the **Before** side. Use GitHub's inline comment control to write and post.
- **Azure DevOps:** The PR opens to the file in the **Files** tab. Hodges includes line numbers for an **After** range. For a **Before** range that can't map to surviving lines (such as a deletion), the link opens the file without line numbers. Select the lines on the website if needed, then click the comment bubble beside the line numbers.

Opening the diff does not give Hodges permission to comment. If you post on the website, GitHub or Azure DevOps uses your browser sign-in and your repository permissions, including any [Microsoft Entra Conditional Access policies](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/conditional-access-policies).

## Run locally

Install Bun 1.4.5 and Node 24 LTS. From the repository root, run `bun install --frozen-lockfile`, then choose one command:

| Command           | What it starts                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `bun run dev`     | Web UI at `http://localhost:5173` and API at `127.0.0.1:3000`. Press **Ctrl+C** to stop both. |
| `bun run desktop` | Builds the same UI and opens it in Electron.                                                  |

In VS Code, open the repository root and install dependencies as above. In **Run and Debug**, choose **Desktop** or **Website** and press **F5**. Desktop launches Electron with the main-process debugger. Website starts both dev servers and opens Edge when Vite is ready. Stop the website's terminal launch with **Shift+F5** to stop its servers and browser session.

### Deployment and packaging

- [Hosted deployment](docs/hosted-deployment.md): run with or without Docker, configure HTTPS and streaming, and allow provider endpoints.
- [Windows packaging](docs/windows-packaging.md): build a signed local APPX, portable ZIP or unsigned Microsoft Store submission.
- [GitHub App registration](docs/github-app.md): configure GitHub sign-in for a build or self-hosted instance.

## Development

See the [architecture map](ARCHITECTURE.md) for how the web and desktop apps work, and the [decision index](DECISIONS.md) for design constraints.

Changing `name` in [`app.config.json`](app.config.json) renames the application, not just its display label. It also changes the desktop app identity and the device keys used for theme, layout and legacy settings migration. Plan how to carry those over for existing users. The `@workspace/*` imports do not change.

See the [shared contracts](packages/core/src/contracts.ts) for the request and result types. `GET /api/auth` returns connection status and display details, never tokens or API keys. `PUT /api/auth` replaces credentials; `DELETE /api/auth` signs out. `POST /api/connection` tests the model connection rather than reviewing a PR.

```sh
bun run typecheck
bun run lint
bun run test
bun run sdk:smoke
bun run build
```

### Review prompts

The [pair-programmer guidance](packages/core/src/prompts/pair-programmer.md) applies to file reviews, PR and commit overviews, and [review chat](packages/core/src/prompts/review-chat.md).

In **Preferences → General → Additional user guidance**, you can ask Hodges to focus on something specific, such as compatibility, or explain a concept in simpler terms. The saved text (up to 2,000 characters) is sent to your model at the end of each file review, overview, description check, and chat request. Do not include secrets. This guidance cannot grant tools or replace Hodges' review rules. Reviews and chat explain changes rather than writing or running code. Changing the guidance does not rewrite existing reviews or conversations.

Start with the [PR prompt](packages/core/src/prompts/pull-request.md) or [file prompt](packages/core/src/prompts/file-review.md). Both use the [shared instructions](packages/core/src/prompts/review.md) and the relevant rubric: [code](packages/core/src/prompts/risk-rubric.md), [document](packages/core/src/prompts/document-rubric.md), [configuration](packages/core/src/prompts/configuration-rubric.md) or [mixed changes](packages/core/src/prompts/mixed-rubric.md). The [scoring rule](packages/core/src/risk.ts), not the model, applies the weights and converts area scores to a rating. Reviews receive host-supplied evidence with the first request and have no tools. Only the [connection test](packages/core/src/prompts/connection-test.md) calls `get_pr_diff`, on a fixed sample. Restart the hosted server or rebuild the desktop app after editing prompts.

### Copilot runtime

The [core adapter](packages/core/src/copilot.ts) imports the pinned [`@github/copilot-sdk` 1.0.34](https://www.npmjs.com/package/@github/copilot-sdk/v/1.0.34). Upstream deprecated it in favour of `@microsoft/copilot-sdk`; don't silently substitute the successor. Keep the matching optional platform package installed: it contains the CLI runtime. No separate CLI login or download is needed.

Bun hosts the SDK on the web server and in Docker; Electron uses its built-in Node main process. `bun run sdk:smoke` exercises the real SDK, platform CLI, tool calls and streamed text in an isolated temporary directory with a loopback provider and dummy key. It has run on Windows x64 and in the Linux x64 container under Bun 1.4.5.

Set `HODGES_REVIEW_METRICS=1` on the host to log source reads, cache hits, file and final assessments, time to the first file report and total review time. SDK metrics distinguish startup and shutdown, session creation, prompt sends, format retries, agent turns and model dispatches. They do not count provider HTTP requests. Times for overlapping SDK calls are summed. Metrics omit repository names, paths, prompts, credentials and responses.

Run `bun run bench:batch` to compare individual file calls with small batches using the real SDK and a loopback provider. It checks which response belongs to which file, malformed responses and call counts, not live-model quality. Production reviews files individually.

## Credits

The repository icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
