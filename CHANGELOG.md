# Changelog

## 2.2.0

### Added

- Type any part of a branch name to [filter the branch picker](docs/guide/pull-list.md#understand-a-branch-before-opening-a-pr-or-mr). Matching ignores case. Choose a branch from the results to enable **Add**.
- [**Create PR…**](docs/guide/pull-list.md#open-a-pull-or-merge-request) (**Create MR…** on GitLab) appears in the branch toolbar after the review finishes if there's no open request from that branch. One click generates a title and short bullet-point description from the overview and opens the provider's form with the branches selected and both fields filled in where supported. You edit and submit the request on the provider's website; Hodges stays read-only.

### Changed

- Review screens have more consistent button states, progress feedback and cancellation guidance across PRs, MRs and branches.

## 2.1.0

### Added

- [**Follow this change**](docs/guide/first-review.md#follow-one-behaviour-into-the-diff) in **Overview → Sources** takes you through the evidence for one behaviour on a PR, MR or pushed branch. Use **Previous** and **Next** to follow code and configuration, then tests and supporting documentation. Hodges scrolls to matching lines or blocks in the inline or side-by-side diff. **Back to overview** returns to the same explanation.
- Comments and replies show **Open**, **Resolved** or **Closed** when the provider reports a thread status.
- The status bar shows active reviews, file progress and how many model calls are in flight or queued across repositories.

### Changed

- PR, MR and branch [overviews](docs/guide/review-order.md#3-overview-how-do-the-edits-work-together) now compare behaviour before and after the change across files, including moves and renames. When the work is mostly a refactor, Hodges explains what moved, what stayed the same and which edits still change behaviour.

### Fixed

- Hodges can now review a file move even when the provider omits the diff, if it can verify that the old and new contents match.
- Fixed missing comments and icons in **Files**. On Azure DevOps, comments now follow their lines when a later push moves them.
- Restored missing links to the last commit that changed a file on Azure DevOps, especially for deleted files.

## 2.0.0

### Added

- Expand a heading marked [**Sources**](docs/guide/review-order.md#trace-a-change-to-its-files) in a PR, MR or branch overview to see the files behind it. Select a path to open its diff, then use **Back to overview** in the file header to close the diff and return to the same heading.
- Show or hide [branches and open requests](docs/guide/pull-list.md#choose-which-lists-to-show) independently under **View → Panels**. Drag the divider when both are visible. Hodges remembers your choices and the split when you restart.

### Changed

- The Windows app now runs on Electrobun. It uses Microsoft's WebView2 Runtime instead of shipping its own copy of Chromium, making both Windows downloads smaller.
- On Windows, upgrading from 1.x starts a new profile. Sign in and reconnect your repositories; the app can't import your old connections, preferences or saved reviews. See the [upgrade instructions](docs/guide/install.md).
- Windows releases now offer only the [portable ZIP and Inno Setup installer](docs/windows-packaging.md). The installer, uninstaller, launchers and bundled Bun runtimes are digitally signed. The APPX is no longer distributed.
- The startup account check now shows its progress in the status bar. If it fails, the main pane still shows the error and a retry button.

### Fixed

- When [replacing a repository token](docs/guide/repository-access.md#replace-a-repository-token), **Check and update all** now checks only repositories under the same Azure DevOps organisation, GitHub owner or GitLab top-level group. In 1.7.0, it could also try the token on repositories belonging to other accounts on the same provider.

## 1.7.0

### Added

- [Review a branch](docs/guide/pull-list.md#understand-a-branch-before-opening-a-pr-or-mr) on GitHub.com, GitLab.com or Azure DevOps Services without opening a PR or MR. Add it with **+** beside **Branches**, then use its card to refresh, review or remove it from the list.
- In [**Preferences → Repos**](docs/guide/preferences.md#repos), the picker shows the same provider icons as the workspace. Each repository starts with its provider's default branch as the review target; choosing another affects branch comparisons in Hodges, not the repository or its PRs. Add up to 1,000 characters of **Repository review guidance** alongside **General review guidance**.
- **Ask Hodges** about a branch overview, file review or selected lines. Branches you follow are checked for new commits during list refresh and reviewed again according to your automatic review settings.
- On the **Files** tab, choose **Exactly** or **At least**, select a risk level, then click **Filter**. Hodges remembers the filter separately for each PR or MR.

### Changed

- When a PR or MR has several changes, its [overview](docs/guide/review-order.md#3-overview-how-do-the-edits-work-together) spells out the count and gives each change a subheading, most important first. Bullets break down the details. A single change can stay a paragraph.
- Large overviews show progress as Hodges combines groups of file reviews and send fewer repeated examples to the model.
- Removed guided walkthroughs from overviews. To inspect the changes behind an explanation, open the diff in **Files**.
- [Large files](docs/guide/preferences.md#how-many-calls-run-at-once) can be reviewed in up to four parts at once. The result stays in source order.
- [Repository setup](docs/guide/repository-access.md#replace-a-repository-token) lets you update a token across saved repositories on the same provider. GitHub sign-in also rechecks disconnected repositories under the same owner.
- Reviews and comments use larger text, and overview bullets have more space between them. The status bar shows your GitHub username without `@`.
- Desktop and hosted reviews use Copilot SDK v2 without changes to your settings. Model retries now respect the delay requested by the model provider.
- [Repository errors](docs/guide/repository-access.md#if-a-repository-read-fails) distinguish rejected credentials, missing permissions, rate limits and provider outages. The message explains whether to reconnect, check access or retry later; opt-in diagnostics record the upstream HTTP status without the response body.
- [Opt-in diagnostics](docs/diagnostics.md#an-action-reports-an-error) show where reviews slow down, fail or need a formatting retry, without logging raw errors or model replies.

### Fixed

- Rerunning a complete overview keeps the same change count when the source, target and file list are unchanged.
- Hodges accepts review JSON wrapped in inline backticks or tilde fences and distinguishes unreadable JSON from a reply with the wrong fields. Error alerts no longer leave a blank row above them.
- **Review failed** stays on the affected file after a refresh, but clears after a successful retry or a new revision.
- Reviews name [unavailable Copilot models](docs/guide/models.md#if-a-model-doesnt-answer). Rubberduck continues with the remaining models when possible.
- **Conversations** opens the chat list. Leaving an overview, file or selected-lines chat after a reply gives it a short title in the background. Changing review settings no longer locks a file chat if its diff and source commit still match.
- Chats tied to earlier reviews can now be deleted from **Conversation history**, not just archived transcripts. Deletion no longer needs a working provider connection and keeps the review itself.
- The **Files** tab recovers missing commit links on large Azure DevOps PRs, even when another file's history is unavailable.
- Branch names stay on one line in the details pane when there is room.

## 1.6.2

### Added

- Images in PR and MR comments and replies, including those on files and lines, now appear inline. They follow your [existing image preference](docs/guide/preferences.md#images-in-descriptions-and-comments): load as you scroll or choose **Show image**. When you reopen a comment, Hodges rechecks its cached preview.
- The [Windows Setup wizard](docs/windows-packaging.md#install-with-the-setup-exe) opens with the Hodges logo and follows your Windows light or dark theme. Run the same version again to **Repair** or **Remove** the app without deleting your settings or saved reviews.
- Overview points can offer **Inspect change** to open supporting evidence in the existing walkthrough, with a way back to the point. Walkthrough evidence limits stay visible when its steps are collapsed.

### Changed

- Copied file reviews include the full repository-relative path. Copied review notes also include the affected source line or range.
- PR and MR [overviews, file reviews and commit reviews](docs/guide/review-order.md) explain related edits as one high-level change, with optional sub-bullets for distinct changes within a feature. Choosing **Short** trims supporting detail rather than dropping unrelated changes. Description checks likewise group evidence that supports the same verdict reason.
- Review explanations emphasise the behavioural difference and its consequence. Overviews keep each distinct risk concise while file notes explain the precise cause; specific unknowns stay beside the claims they limit. Test assertions aren't presented as passed tests. The guide links the [supporting research and its limits](docs/guide/review-order.md#why-explanations-take-this-shape).

### Fixed

- HTML comments such as automated-review markers stay hidden in PR and MR comments and replies. Images inside hidden comments are not loaded; comment syntax shown in code remains visible.

## 1.6.1

### Added

- **View → Manage repositories** opens repository setup from the browser or desktop workspace.
- Drag [saved repositories](docs/guide/repository-access.md#open-the-workspace) or use the up and down arrows to reorder them. The workspace picker remembers that order and shows only connected repositories. Reordering doesn't change the active repository.

### Changed

- The **Connect repository** button now sits at the right of the access form, with URL guidance beneath the field. The primary action on each setup step sits just below the last form, aligned to the right.
- Choose [**Update**](docs/guide/repository-access.md#replace-a-repository-token) beside a connected repository to replace its token. A single hint beneath the token field explains the required access and warns that updating clears that repository's saved reviews and chats. **Cancel** discards the draft and returns to the add-repository form without changing access.

## 1.6.0

### Added

- **Preferences → Diagnostics → Clear local review data…** clears review data across repositories without signing you out or resetting preferences.
- **Files** links each path to its last known commit. Reopening large PRs fills in missing links.
- **Files in this commit** shows the file count and expands to list changed paths. Both are cached locally.

### Changed

- On reopening a review, tab ratings and counts appear before the lists load. The saved **Description** verdict stays visible during loading; rechecks show a spinner.
- Repeat reviews reuse verified patches and file contents. Large GitHub PRs fetch only missing file pages.
- Reopening a PR loads discussion markers in batches, not file by file.
- PR cards group the ahead and behind counts at the right edge.

### Fixed

- Empty PR and MR descriptions no longer show an empty Hodges review header.
- List refreshes pause on provider rate limits without clearing the list.
- GitLab file renames with unchanged contents no longer block the MR overview.
- PR cards show **Review** until the first completed overview, then **Review again**.
- Opening a writable chat focuses the question box unless you've moved focus elsewhere.
- **Automatically refresh the list** uses the same label for every provider.
- Commit descriptions wrap to the panel width instead of breaking mid-sentence.
- Opening or refreshing PRs no longer prevents running reviews from saving. Late reads and reviews can't overwrite newer results.
- Azure DevOps file counts match the displayed head commit. Delayed merge metadata no longer makes reviews or chats appear outdated.
- New GitHub comments no longer interrupt PR loading, and pushes during loading can't mix revisions in large PRs.
- GitHub PRs retry short file or commit lists, reject excess entries or repeated paths, and discard snapshots when counts shrink.
- File list corrections retire stale ratings, even when only a rename's source path changed. GitHub previews no longer show removed paths.
- Freshly saved reviews no longer expire early, and expired or evicted reviews aren't reused.
- Restored and reused file reviews no longer link to missing conversations.
- Saved GitHub line chats recheck **Contents: Read-only** access unless their lines came from a verified PR patch.
- The review cache enforces its 128 MiB per-workspace limit across restarts and evicts old entries without a full scan.
- Fixed an intermittent Windows CI timeout when testing cache restoration.

## 1.5.0

### Added

- When the main change spans files, the Overview can offer **Walk through this change**. Follow a short sequence from caller to implementation or test, jump to the reviewed lines, and see what the evidence couldn't establish. The walkthrough is saved with the reviewed comparison.
- On the **Description** tab, **Hodges says…** explains why the title and description match the changes or where they differ. You can copy the explanation. While the review runs, a spinner shows whether Hodges is waiting for file reviews or checking the wording. The author's description stays readable in its own panel below.
- Read [posted comments](docs/guide/first-review.md#read-user-comments) with the author's name, posting time and threaded replies. Open **Comments** for general discussion or **Files** for comments on a particular change. Comments are shown by default, never sent to the model, and can be hidden in **Preferences → Workspace**.
- Review [GitLab merge requests](docs/guide/repository-access.md#gitlab) in the browser or desktop app, including projects in subgroups. **Comment on MR** opens the first selected line on GitLab without posting anything.
- **New conversation** opens a fresh chat immediately with the same review evidence. Hodges archives the previous messages and names the transcript in the background. Reopening **Conversations** resumes the last current chat, and streamed replies replace **Hodges is thinking** in the transcript.
- Delete individual archived chats directly from **Conversation history**. The current PR conversation is labelled **Asking Hodges...**.
- Sort PRs by **Last updated**. Independently choose **Opened** or **Last updated** as the timestamp shown in the list and PR header. If the provider doesn't report an update time, Hodges uses the head commit's time instead.
- Select the account in the status bar to open **Preferences → Account**. When signed out, the same shortcut opens account setup.

### Changed

- You can open a PR while its list badges are still loading. Its saved overview, risk ratings and review-note counts can appear together while current details load. Editing the PR description no longer makes Hodges reload unchanged GitHub or iteration-backed Azure file and commit lists. Large file lists reveal more rows as you scroll or choose **Show more files**.
- Reopening a PR shows the last known file count, file rating and description check on their tabs while Hodges checks for changes. An edit to the title or description clears its old verdict even without a new commit.
- When you reopen a description, [cached images](docs/guide/preferences.md#description-images) can appear while Hodges checks for updates. The status bar shows when the check is running, and updated images replace the previews in place.
- Large files now use review blocks of up to 48,000 UTF-8 bytes or 1,600 diff lines, whichever comes first. Hodges compares the block summaries so it can explain a shared change once. This step doesn't rescore the file or change its line notes.
- Large PR overviews now use every completed file review, even when the summaries won't fit in one request. Hodges combines them in groups of up to 48 inputs or 48,000 UTF-8 bytes, then combines the results if needed. If a stage fails, it reports the error instead of publishing an overview that skips those files.
- The overview leads with the main change, explains how supporting edits fit in, and calls out independent changes separately. Its word limit grows with the number of reviewed files and changed lines, up to 650 words on **Short**, 1,000 on **Medium** and 1,500 on **Long**. A change repeated across hundreds of files can still take just one paragraph.
- Whole-PR reviews now check the description against the reviewed files before writing the overview. Useful details from a good description go into the overview. Misleading claims are explained on the **Description** tab and don't raise the risk rating. Empty descriptions are skipped.
- Preferences now opens on **Workspace**. **Review runs** controls when reviews start and how many can run at once; **Review style** controls their length and focus. Logging is under **Diagnostics**.
- The **Filter** button shows a count when filters are applied, even when the filter panel is closed.
- Relative timestamps use ten-minute intervals during the first hour, in both the list and the PR header. The **Date and time** format is unchanged.
- Choose **Review** on any commit row without expanding it, or **Review again** for a commit you've already reviewed. Each row shows the commit time when available. Expand it to read the message and the latest review, if there is one. Only the commit marked **HEAD** supplies the rating on the **Commits** tab.

### Fixed

- Signing out now returns to **Account connection** without selecting a sign-in method. Account action errors stay with the form that needs attention. Local model endpoints no longer need a dummy API key.
- After signing back in, reconnect saved repositories without re-entering their URLs. Use your current GitHub sign-in for a GitHub repository where it has access, or enter a read-only token for each repository. A failed check leaves the address in the list so you can retry.
- **Manage repositories** stays open while you reconnect repositories or update their tokens. Choose **Open workspace** when you're ready. Each row shows its connection status, with compact controls grouped on a second line when space is tight.
- Saving **Review guidance** keeps existing PR ratings visible without starting another review. The preference now explains that changes apply only to new reviews and chat requests.

## 1.4.0

### Added

- The toolbar below the repository selector opens either **Filter** or **Sort**; active filter tags stay visible. Sort all pages by time open, overview risk, author or approval count without closing the selected PR. Each repository remembers its order between launches and defaults to **Time open → Newest first**.
- PR cards and the open PR header show how long a PR has been open: hours for the first day, then days. Choose **Date and time** under **Show when a PR was opened** in Preferences to see the local opening time instead.
- When a refresh finds more comments on one of your PRs, the comments indicator pulses for ten seconds (a steady outline with reduced motion). If you're reading that PR, its badge says **New**; otherwise, the status bar links to it until you open it.
- The PR toolbar can start or cancel a whole-PR review from any tab. **Review again** inside **Overview** rewrites only the overview from matching saved file reviews.
- The **Description** tab shows the PR text and the verdict on whether it matches the changes. Recheck or cancel there without rerunning file reviews or the overview. By default, opening or refreshing a reviewed PR rechecks an edited title or description; turn off **Recheck edited PR descriptions** to do this manually.
- Supported images in PR descriptions load inline as you scroll. Turn off **Automatically load images in PR descriptions** under **Preferences → General → Pull requests** to load individual previews with **Show image** instead.
- In **Files**, a collapsible **Tests** section groups files recognised by test directory or filename. Grouping doesn't change which files are reviewed.
- Choose **Inline** for a single diff column with old and new line numbers, or **Side by side** for two columns. The choice carries over to the next file.

### Changed

- The open PR list refreshes every five minutes by default, down from ten. Saved intervals are unchanged.
- PR cards keep the overview risk rating; the description verdict is now on the **Description** tab. Beside the author, colour-coded indicators show the changed-file count, comments, approvals, draft status and merge conflicts.
- In both panes, a tick shows the approval count and a separate marker identifies your vote. Azure DevOps can confirm your vote even when its reviewer list is incomplete: `2+` means at least two approvals. The pill stays hidden if no approvals are confirmed.
- The overview stays expanded. Review actions are labelled **Review again** or **Cancel review** across sections. In **Files**, the change type sits beside the copy button and the risk rating stays at the far right of the row. Expand **Risk by area** above the diff without hiding any changed lines.
- **Conversations** toggles the chat panel and stays highlighted while it's open. Chat follows the open file's latest current discussion without sending a question, or shows PR history if no file is open. Selecting a file discussion from history reopens that file if it's still in the PR.
- Setup shows which step is pending: GitHub approval, sign-in confirmation, API key connection or model loading. The connection form stays hidden during confirmation, and Copilot model selectors in Setup and Preferences stay disabled until the list loads successfully.
- Reviews, connection tests and model discovery pause after temporary failures and allow more time on each retry. **Ask Hodges** allows one minute for the first attempt, two for the second and four each for the last two. File reviews use the same three-retry budget for unreadable responses and fresh attempts.
- [Opt-in diagnostics](docs/guide/preferences.md#record-diagnostics) include provider and model information, file and commit counts, risk ratings, handled failures, and the counts behind PR card indicators. A `pr=` label lets you follow one PR without logging its repository, number or account identity. Desktop background and interface events are labelled separately in one `hodges.log` per session.

### Fixed

- **Previous risk** and **Out of date** require a confirmed change from the commit reviewed, not a model change or a file re-review. Overviews and files each track their own reviewed commit. A banner flags an outdated overview; on the PR card, review progress temporarily replaces the warning while a replacement overview is being generated.
- Re-reviewing a file with unchanged evidence and settings no longer interrupts an overview in progress. If the evidence or models do change, the saved overview remains available until you choose to regenerate it.
- Reopening a reviewed PR after a push now triggers the configured re-review even when the overview came from cache or a review of the old commit overlaps the refresh.
- File reviews can be started or cancelled from a collapsed row. If the diff is already open, it stays open and shows progress in place of the old review. Cancelling a re-review or losing the model connection brings the saved review back.
- A file assessment timing out no longer interrupts other assessments running at the same time with the same model.
- Large-file reviews combine block summaries in fewer model calls. If a stage fails, the error identifies it and a retry reuses matching blocks and intermediate summaries. PR overviews keep full file summaries when they fit without the patches.
- Standalone file reviews start the model runtime while checking the diff if a slot is free. Large GitHub file reviews no longer download the same patch twice.
- Azure DevOps PRs open and show deleted-file diffs even when Azure supplies only the original path.
- In VS Code, **F5** with the **Desktop** profile prepares the local Electron executable instead of reporting a misleading missing Node binary error.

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
