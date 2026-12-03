# Changelog

## 1.4.0

### Added

- A full-width toolbar below the repository selector opens either **Filter** or **Sort** without hiding active filter tags. Sort by time open, overview risk, author or number of approvals in either direction. Each repository defaults to **Time open → Newest first** and remembers its order between launches. Sorting applies across all pages and keeps the selected PR open.
- **Review again** in the PR toolbar starts a whole review from any tab. Inside **Overview**, the same button regenerates only the overview using verified, saved file reviews; it does not rerun files, commits, or the description check.
- The **Description** tab after **Files** shows the PR description and its verdict. Choose **Review again** or **Cancel review** there without regenerating the overview or file reviews. Opening or refreshing a reviewed PR also checks edited wording by default; turn off **Preferences → General → Recheck edited PR descriptions** to recheck manually.
- Supported images in PR descriptions now appear inline as you scroll. Turn off **Automatically load images in PR descriptions** in **Preferences → General → Pull requests** to see an image icon and a **Show image** button for each preview instead.
- A red **Out of date** pill and a banner flag a PR overview only when the source commit differs from the one reviewed. File reviews track their own reviewed commit. Neither warning depends on running a commit review.
- Changed files now have a collapsible **Tests** section for common test directory and filename conventions. Test files are still reviewed normally.
- Choose **Inline** to see removed and added lines in one column with their original and updated line numbers, or **Side by side** to compare columns. The layout choice carries over to the next file.
- Opt-in diagnostics now show PR list pill counts. Opening or refreshing one PR logs its file count, draft status, approvals, comments and conflict status without recording identities.
- Each card in the open PR list now shows the number of changed files beside the author. The file count, comments, approvals, draft status and merge conflicts each have a distinct, muted pill colour in both themes.
- Opt-in diagnostics now identify the repository provider, account configuration, review models, file and commit counts, risk categories and handled failures without including repository or account identifiers.

### Changed

- PR list cards show the overview risk without a description verdict. The **Out of date** pill appears first until a replacement PR or overview review starts, then gives way to its progress spinner and label. If the review stops without updating the overview, the pill returns.
- The main overview stays expanded. Review actions use **Review again** or **Cancel review** across sections. The rating stays at the far right. **Review again** has a subtle border and the same text colour as **Ask Hodges** and **Conversations**. File review buttons align in one column, with progress immediately to the left of **Cancel review**. File rows show the change type in a small outlined pill beside the copy button. Copy icons use the same size and stroke throughout the app.
- A file’s risk pill stays on its row instead of being repeated in the open review. **Risk by area** expands above the diff without hiding the changed lines.
- Open PRs now refresh every five minutes by default, down from ten. Existing saved intervals are unchanged.
- The **Conversations** button toggles the chat panel and stays highlighted while it's open. It opens the visible file's conversation, or the PR history if no file is open. Choosing a file discussion from history reopens that file if it's still in the PR.
- Setup now shows a spinner and tells you when it is waiting for GitHub approval, finishing sign-in, connecting with an API key or loading Copilot models. The connection form no longer reappears while sign-in is being confirmed.
- Desktop diagnostics now combine background and interface activity in one `hodges.log` per session. Desktop interface events no longer appear as web events.
- Reviews, connection tests and model discovery now pause between retries and give the model longer to respond after a temporary failure. **Ask Hodges** allows 1 minute to finish the first reply, then 2, 4 and 4 minutes on retries.

### Fixed

- **Previous risk** and **Out of date** now agree: both require a confirmed change to the PR's source commit. Changing models or re-reviewing a file on the same commit no longer labels its overview risk as previous.
- Re-reviewing a file with unchanged evidence and settings no longer interrupts an overview already in progress. If the file evidence or models change, the saved overview remains available without regenerating automatically. Choose **Review again** on **Overview** to update it.
- Large-file reviews now combine short, structured block reports in fewer model calls. Retrying starts at the saved block count and reuses matching intermediate summaries. Errors identify the failed stage, and a format retry for the final explanation asks for prose rather than JSON. Large PR overviews retain full file summaries when they fit without the patches.
- An unreadable file review now uses the remaining retries before Hodges shows an error. Format corrections and fresh attempts share the same three-retry limit.
- Opening a reviewed PR now checks the saved overview's source commit against the current head even on a cache hit. If a push made it out of date, an overlapping refresh or review of the old revision no longer prevents the configured re-review.
- The list and the open PR show a tick and count when anyone has approved, with a separate person-with-check icon when your vote is included. Zero approvals show no pill. Azure DevOps can confirm your vote separately when the reviewer list is incomplete; a `+` marks a lower bound.
- Start or cancel a file review from its collapsed row. Choosing **Review again** keeps an open diff in place and shows a **Reviewing…** label and spinner in the old review's place. **Cancel review** in the PR toolbar is available on every tab throughout a whole-PR review.
- An open chat now follows the selected file instead of showing the previous file's conversation. Returning to a file reopens its latest current discussion without sending a new question.
- Azure DevOps PRs can now open and show deleted-file diffs when Azure supplies only the file's original path.
- Standalone file reviews now start the model runtime while checking the diff when a review slot is free. Large GitHub file reviews no longer download the same patch twice before starting.
- Pressing **F5** for the **Desktop** profile in VS Code now downloads Electron if its executable is missing, instead of failing with a misleading missing Node binary error.
- Copilot model dropdowns in Setup and Preferences stay disabled until the model list loads, including when a failed load needs to be retried.

## 1.3.0

### Added

- Turn on [diagnostic logging](docs/guide/preferences.md#record-diagnostics) in **Preferences → Developer** to troubleshoot failed actions and slow reviews. The desktop app writes logs to a folder you choose; the web app sends logs for your workspace to the server console. Logging is off by default and excludes credentials, file paths, prompts, diffs and model responses.

### Changed

- Whole-PR overviews have 30% more room at every [review length](docs/guide/preferences.md#choose-the-length-and-focus). They can use paragraphs and bullets to explain independent changes across the branch instead of following just one workflow.
- Large file reviews can assess two change blocks at once when review slots are available. GitHub reviews reuse file listings and patch-page reads, and reviewing a recently opened Azure DevOps diff can reuse its verified contents.
- Smaller production packages: the Windows app ships US and UK English Electron language resources. Both Windows and hosted builds omit dependency type declarations and source maps while retaining the native Copilot runtime.
- Windows and Linux x64 packages also omit the SDK's unused search tools and automation plugins.
- Reorganized the core, desktop, server and web code and tests by feature, and added file-size checks to keep modules focused.

### Fixed

- The PR list and open PR now read Azure DevOps approvals directly from the reviewers list, so refreshing shows a new or withdrawn vote even when the PR itself hasn't changed.

## 1.2.1

### Fixed

- Refreshing an Azure DevOps PR no longer hides your approval tick or the approval count in the PR list or the open PR.

## 1.2.0

### Added

- In **Files**, select a heading such as **Code** or **Configuration** to collapse its section. The file count stays visible. Hodges remembers the choice for that PR in the current workspace and reopens all sections when a new PR review starts.
- PR, file and commit review footers show which models contributed and when the review ran, in your local time.
- Filter the PR list by risk status. Combine ratings such as **Risky** and **Dangerous**, or choose **Not reviewed** to find PRs still awaiting review.
- The Comments pill in the open PR shows the number of comments when the provider supplies a complete count. Hover over the comments icon in the PR list to see the same count in its tooltip.
- Each repository remembers its PR filters when you switch repositories or reopen Hodges. Clearing filters or removing a repository forgets only that repository's filters.
- When you've approved a PR, **Approved by you** shows the total number of individual approvals, including yours, if the provider supplies a count. The PR list shows the same pill beside the author.

### Changed

- File reviews explain what changes for a user or maintainer; the PR overview connects those changes rather than listing files. Risk notes focus on what can go wrong and when. The scoring scale is unchanged.
- **Ask Hodges** can now answer engineering questions with code examples, commands and configuration snippets instead of prose alone. It shows examples as text; it does not run them, draft PR comments or post them.
- In-progress review messages now end with an ellipsis, such as “Reviewing…” and “Hodges is generating an overview…”.
- Hodges reviews large text diffs in blocks and combines them into one file report. A shortened preview does not shorten the review. If any block cannot be assessed, the file gets no new rating; retrying in the same session can reuse completed blocks.
- PR list refresh results appear briefly in the status bar instead of interrupting the list. Hovering over a card shows its branch details in a tooltip; icons with their own tooltips show those instead.
- Applied author, draft state, approval and risk options stay visible in the filter picker but cannot be added twice.
- Separate reviews of the latest commit now run only when you choose **Review commit**. New commits can still trigger a review of the whole PR.
- Draft PRs in the list now have a shaded pencil icon to distinguish them from the actions menu.

### Fixed

- The Commits tab no longer shows a fixed `0/1` while reviewing. The head commit shows file progress and when Hodges is writing its summary.

## 1.1.0

### Added

- The selected repository's open PRs refresh every ten minutes by default. Change the interval or turn it off in **Preferences → General**. Manual and automatic refresh close the pane if its PR has closed or merged. A new source commit triggers a review of the open PR only when both automatic PR review settings are on.
- The completed PR overview includes **File risk count** and **Diff notes issues** below the review text. These count reviewed files by rating and diff notes by issue type.
- Filter the PR queue by author, PR number, draft state, title or **My approval** using removable tags. Filtering for **Unapproved** keeps PRs whose approval status is unknown.
- Queue cards distinguish unreviewed and partially reviewed PRs. The open PR indicates whether it has comments, whether you've approved it, whether it's a draft and whether it has confirmed merge conflicts.
- Copy individual questions and answers from a review chat, including code blocks, without selecting text.

### Changed

- **Ask Hodges** now welcomes general software engineering questions and comparisons with other tools, even when they aren't part of the selected change.
- Reviewed PR cards show **Overview risk** beside the **Description** pill. Description verdicts use the same colours as in the overview. Icons beside the author indicate comments, drafts and merge conflicts; the **…** menu holds review, refresh and cancel actions.
- **Ask Hodges** now allows two minutes per reply attempt. Chat and reviews retry temporary model failures up to three times per assessment; an unfinished chat reply is replaced, not saved twice.
- **Ask Hodges** and **Review again** now use compact outlined buttons on PR, file and commit reviews. **Conversations** has a matching outline on the main tab bar.
- The PR queue now starts at a quarter of the workspace width, giving the review more room. Saved divider positions are unchanged.
- Each PR queue card now shows both the source and target branches, with an arrow indicating the merge direction, just like the main PR pane.
- Refreshing the PR queue briefly shows the counts of new, updated and closed PRs.
- Reorganised the [user guide](USERGUIDE.md) into chapters covering installation, model selection, repository access and the review workflow. It now explains review order, Rubberduck second opinions and how concurrency affects reviews.

### Fixed

- Raising **Concurrent reviews** during a PR review now lets pending files start without waiting for the current files to finish. Standalone file reviews also reuse their model connection when double-checking a finding, without sharing conversation history between the two checks.
- The Windows installer and Start tiles now use artwork sized for the display. The installed and portable apps use transparent Hodges icons on the taskbar.
- The PR overview no longer shows a stale verdict after the title or description changes. A note distinguishes stale checks from failures and timeouts. With automatic reviews enabled, reopening a current overview with an interrupted description check resumes just that check.
- **Ask Hodges** on a completed review can reopen its saved conversation, including one from an earlier review. Outdated conversations remain read-only.
- Each PR card distinguishes progress on its overview, description, file and commit reviews. Switching repositories in the dropdown doesn't cancel in-flight reviews.

## 1.0.0

Initial release of Hodges, a read-only tool for reviewing GitHub and Azure DevOps pull requests.

### Added

- Explore changes at the pull request, commit, or file level and check review findings against the diff.
- Use GitHub Copilot or your own model provider to summarise changes and answer follow-up questions.
- Run Hodges as a Windows desktop app or in a browser using Docker.
