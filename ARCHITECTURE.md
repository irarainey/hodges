# Architecture

The Vue application runs in a browser or an Electron renderer. At startup it selects one `ApiClient` for account and review requests. Both hosts call the same core analysis service. Platform-specific UI actions can use the browser API or a named preload method; [copying a device code](packages/web/src/account/GitHubDeviceChallenge.vue) is one example.

| Component  | Owns                                                                                | Read when changing it                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web        | Pages, UI state and client selection                                                | [Bootstrap](packages/web/src/app/main.ts), [session store](packages/web/src/account/session.ts), [transport adapters](packages/web/src/api/)                                                          |
| Core       | Shared contracts, repository reads, device login and model reviews                  | [Open PR list](packages/core/src/pulls/list/read-page.ts), [PR details and changed files](packages/core/src/pulls/details.ts), [file diffs](packages/core/src/diff/file-change.ts)                    |
| Web server | Hono routes, session lifetime, provider endpoint policy and SSE                     | [Entry point](packages/server/src/app/main.ts), [route registration](packages/server/src/app/app.ts), [sessions](packages/server/src/sessions/sessions.ts), [local data and logs](docs/local-data.md) |
| Desktop    | Window and sender trust, privileged operations, credential vault and preload bridge | [Main](packages/desktop/src/app/main.ts), [preload](packages/desktop/src/ipc/preload.ts), [vault](packages/desktop/src/account/vault.ts), [packaging](docs/windows-packaging.md)                      |

Both hosts use the [same API contract](packages/core/src/contracts/api.ts). A review returns an explanation, a record of what was reviewed and any findings tied to changed lines. It doesn't return an approval decision. With automatic reviews off, readers can inspect the diff without calling a model. Neither host can write to a PR: the comment shortcut opens a [provider link](packages/core/src/repository/links.ts), as specified in [ADR 0007](docs/adr/0007-read-only-comment-handoff.md).

Inside core, follow a review from [reading the provider's changes](packages/core/src/pulls/snapshots/pull.ts), through [building the patch](packages/core/src/diff/snapshot-change.ts), to [reviewing the files and writing the overview](packages/core/src/review/overview/assessment.ts). The cache keeps [evidence a new review can reuse](packages/core/src/cache/revision-entries.ts) separate from [reports the reader can still open](packages/core/src/cache/history.ts). Both hosts use the same `@workspace/core` entry points; see the [core maintenance guide](.github/instructions/core-maintainability.instructions.md) when adding a module.

## Posted comments

**Files** [fetches comments for the whole diff](packages/core/src/pulls/inline-comments/read.ts), not separately for each file. It checks both the source and base commits: changing the target can move a line even when the source hasn't changed. The PR pane [fetches general discussion](packages/core/src/pulls/inline-comments/pull-comments.ts) separately. The **Comments** tab appears if that read returns comments, not simply because the PR card has a count.

Core passes along the provider's reply links. The [renderer](packages/web/src/diff/comment-threads.ts) groups replies with their visible parent; it doesn't guess from timestamps or quoted text. Turning off **Show user comments** stops both display reads, but the PR list still checks counts. Comment text and authors stay out of review evidence, chat and diagnostic logs.

## Diagnostic logging

Logging is off by default. On desktop, the main process saves the setting and writes the files. The renderer can select a destination only through the native folder picker. In the browser, each workspace opts in separately. The server checks its signed preference before writing HTTP and model activity or a batch of approved browser events to the server console. A visitor can't choose a server path or turn logging on for someone else. Turning logging off stops new entries even for work already running. Both hosts write only fixed event fields, never request bodies, URLs or exception text.

The pinned [Bun dependency patches](patches) block two output paths that bypass the host logger: the SDK's subprocess stderr and session console, and the HTTP adapter's error output. A response-write failure signals the request logger without forwarding the exception. Before headers it returns a generic 500; after headers it interrupts the stream rather than appending an error to a successful body. Keep these patches in the hosted install and stage the same SDK on desktop. Re-run the SDK and HTTP process-output tests when updating either dependency; do not redirect the process-wide console.

The host attaches diagnostic context to the current request or review, not to a global “current repository”. Classify failures before replacing them with UI-safe replies; count recoveries separately so an optional read or successful retry does not turn a completed operation into a failure. Only allowlisted model names, field names, risk categories and counts belong in the log: even a valid model ID can identify a private deployment. Renderer events cannot supply host context.

PR-specific activities carry a matching key (SHA-256 of the canonical repository URL and PR number). Never print this digest: a known repository and PR number would be easy to guess. The destination writes only a truncated HMAC using a fresh in-memory secret for each desktop log file or hosted app instance. The hosted HMAC also includes the signed workspace identity, so two visitors cannot match PRs across their logs. This needs neither a database lookup nor a persisted identifier, and also works when reading the PR fails.

## Follow one connection test

1. The page calls the injected client with a text callback and cancellation signal. It does not select the host or parse a wire message.
2. In a browser, the HTTP adapter calls the API. The server resolves the cookie to a session, obtains its credentials and calls `AnalysisEngine`. Text and terminal events return over SSE. [Route tests](packages/server/test/sessions/boundaries.test.ts) · [Stream tests](packages/web/test/api/connection.test.ts)
3. On desktop, the IPC adapter calls preload. Main obtains credentials from the vault and runs the same engine. Preload correlates text and cancellation with the request and removes its listener when finished. [Stream tests](packages/desktop/test/ipc/preload-streams.test.ts)
4. The [core adapter](packages/core/src/copilot/service.ts) runs the probe with a fixed sample tool. The [runtime](packages/core/src/copilot/runtime.ts) creates the isolated environment and manages the SDK client from startup to shutdown; the [session adapter](packages/core/src/copilot/session.ts) restricts tools, streams text and disconnects the session. The [smoke probe](packages/core/scripts/smoke.ts) exercises the SDK, platform CLI, tool dispatch and text deltas with a local simulated provider.

For a contract change, follow the affected operation through both paths. For a host-only change, start at that host's entry in the map.

## Follow one PR review

The [workspace picker](packages/web/src/workspace/workspace.ts) shows only saved addresses for which the host reports a connection in the current session. Setup lists all saved addresses so the user can reconnect without retyping URLs. A saved address is a preference, not proof of access.

Each [repository workspace](packages/web/src/workspace/RepositoryWorkspace.vue) owns its review requests. The dropdown changes which pane is visible, not which requests are running. Keeping controllers separate matters because two repositories can have the same PR number. Removing a repository or leaving the workspace disposes its controller; changing accounts clears its review state.

1. **Start the job.** The [workspace controller](packages/web/src/workspace/pull-workspace.ts) can request a review when a PR opens. On refresh, it closes a PR that is no longer open. A confirmed new head on the selected PR can trigger a whole-PR review if both automatic review switches allow it. An edited title or description on the same head can trigger just a description check.
2. **Get the evidence.** The [hosted route](packages/server/src/review/summary.ts) and [desktop handler](packages/desktop/src/review/handlers.ts) get changes from the provider, never from a renderer-supplied diff. For GitHub and Azure DevOps, a recent details read can return a one-use [snapshot ticket](packages/core/src/pulls/snapshots/prepared-pulls.ts). The host checks the revision before reusing the snapshot. Without a valid ticket, and always on GitLab, it reads the changes again.
3. **Review the files.** The [coordinator](packages/core/src/review/selection.ts) checks file fingerprints and [schedules](packages/core/src/review/scheduler.ts) missing assessments under the session limit and the process-wide ceiling of 12 model jobs. Before publishing a serious finding, it checks the draft in a fresh model session against related source from that commit, when available. Only the checked report can appear in progress, chat, the cache or an overview. [ADR 0008](docs/adr/0008-serious-file-findings.md) explains why.
4. **Check the description.** If the PR has a description and at least one reviewed file, [compare the title and body with the file summaries](packages/core/src/review/overview/description.ts). This check can use a selection of summaries on a large PR. Its verdict and optional note belong to that wording and revision. Rechecking just the description doesn't change the saved overview or score. On GitHub, after confirming Contents access at the reviewed head, the host can [verify a whole-file summary without rereading the blob](packages/core/src/review/files/description-file.ts): the complete listed patch and blob SHA must match the saved fingerprint. Other cases still verify the diff and context as before.
5. **Build the overview.** [Synthesis](packages/core/src/review/overview/synthesis.ts) sends the selected model or Rubberduck panel the file assessments and as much diff evidence as fits. A file reviewed in full may contribute only a diff excerpt here. If the patches don't fit, the overview can use the file explanations without them. It can also use a detail from a **Good** description check, but not the author's wording or a mismatch verdict. The host checks the revision again before publishing the overview.

When even the summaries won't fit, [group synthesis](packages/core/src/review/overview/groups.ts) sends every completed file explanation to the primary model in path order. Each first-round group holds up to 48 inputs or 48,000 UTF-8 bytes of JSON, whichever comes first. These inputs are file assessments, not [blocks of diff lines](#large-files). The model describes what changed and cites its inputs. The host checks that none was skipped and keeps a supporting file path for each result.

The [final overview request](packages/core/src/review/overview/evidence.ts) has a separate 32,000-byte budget for evidence. If the group results take more than 14,000 bytes, the host combines them again. That leaves room for finding examples, counts and source excerpts.

The final model links each group result to a paragraph or bullet. One paragraph can cover several results that explain the same feature. These checks establish which inputs contributed, not whether the prose is correct. If a group fails, the host doesn't publish a partial overview.

### Commit reviews

The reader can [review any listed commit](packages/web/src/review/commits/CommitList.vue) without generating a PR overview. For a non-head commit, the host first checks that the provider still lists it in the PR. It compares the commit with its first parent (or the empty tree for a root commit). The final assessment includes the strongest serious finding, its line and the context used to check it; the reviewer must verify the consequence for the commit as a whole.

Only the head commit review can use a matching PR assessment as context or supply the **Commits** tab rating. The UI allows one commit review at a time per PR and disables the commit action during a whole-PR review. A fresh PR review clears the current head result but keeps saved commit reports. The PR overview doesn't use historical commit reports or messages, and PR file reviews don't use patches comparing individual commits to their parents.

### Saved results

The [review cache](packages/core/src/cache/review-cache.ts) keeps guards for in-flight writes in memory and completed reports in [host-side SQLite](packages/core/src/cache/sqlite-store.ts). Reuse is limited to the authorised repository, PR and review profile (models, length, guidance and prompt version). Across revisions, the file path, fingerprint and context must still match. A report that no longer qualifies for reuse can still be displayed. Removing a grant or ending its session clears both source and review data.

A file re-review doesn't start a new overview. If the head, diff, source context and review settings still match, a new file explanation won't interrupt an overview already using that evidence. The latest review replaces the file's result, but the saved overview still describes the review that produced it. If the inputs change, an overview based on the old inputs can no longer be reused or saved as current.

Both Bun and Electron's main process use the built-in `node:sqlite` module. Writes are transactional; the write-ahead log lets readers continue during a write. Cached results expire after 90 days by default, or sooner if the hosted session ends. The store also trims each scope to a 128 MiB payload budget. Running jobs, cancellation signals, model processes and one-use snapshot tickets live only in memory. The renderer has no direct filesystem or database access.

### Conversations

Review buttons and line selections link to a stable conversation ID. **New conversation** clears the pane immediately; a new question waits only for the host to confirm the reset, not for a title. In one version-checked transaction, the host archives the previous turns under a read-only ID and clears the turns on the original ID. The review evidence stays in place. The archive initially uses the opening question as its title.

A separate, bounded host job names the opening exchange without resending the diff or later turns. It belongs to the repository grant and session, not the pane or HTTP request. It can update only an archive that still exists, never the active transcript. The last-opened ID belongs to the same repository, PR and host cache; reopening still checks review freshness and read access.

Deleting a conversation removes its transcript and history entry together. The host checks the stored archive flag inside that transaction: an outdated review may appear in history, but its original ID still belongs to the review and cannot be deleted this way.

### Ratings and line notes

The [scorecards](packages/core/src/review/reports/risk.ts) define the areas and weights for code, documents and configuration. For a PR or commit, the host chooses the scorecard from the eligible file list before shortening or grouping the evidence. It uses the cross-file scorecard when the list mixes categories, is empty or was truncated by the provider. The host calculates the rating from assessed areas. For an all-OK file, `scores:0` and `findings:[]` suffice alongside the explanation.

Each serious file score needs a finding with a consequence category, a signed line reference and one brief comment explaining the score. [ADR 0008](docs/adr/0008-serious-file-findings.md) defines the limit. The model reads the patch without extra line labels and uses the hunk headers for locations. The host [checks](packages/core/src/review/reports/parse.ts) those locations against the [changed lines](packages/core/src/diff/lines.ts). A note belongs to that diff; it is never posted as a PR comment.

## Source reads and cache permissions

The [repository reader](packages/core/src/repository/reader.ts) sends credentials only to the connected provider's HTTPS API: `api.github.com`, `gitlab.com` or `dev.azure.com`. It checks the destination before renewing a token, retries only that destination and refuses redirects. For GitLab, requests stay under the connected project's API path, including for MRs from forks. The only exception is `/api/v4/user`, which identifies the account behind the repository token.

Description images are for the reader, not the model. Before fetching an image or confirming it as current, the host matches its key against the live description. It reads repository images at the PR head, GitLab uploads from the connected project and Azure attachments from the selected PR. For public GitHub media it checks each redirect and sends no credentials. Only size-limited raster images reach the renderer; these previews aren't saved to the review cache.

Images requested together can share one in-flight description read within the same session, grant and PR. Each image still checks its own resource. Once the description read finishes, later requests must read it again.

Each host session keeps up to 32 encoded previews (16 MiB total) in memory. A cached preview belongs to the repository grant, PR number and description image key. To avoid waiting on the provider when reopening the description, the UI can provisionally show that preview after the host checks the active session and grant. It may briefly show the previous contents, even if the image has since been removed. The status bar indicates when cached images are being checked; a failed check removes the provisional image and shows the error beside it.

The browser tab keeps copies under the same memory limits. A `204` on a cached-first read means the tab's opaque tag matches a preview in this host session; it does **not** mean the image is current. Only a separate live read can return `304 Not Modified` after the exact provider resource confirms its ETag. Otherwise the host sends new bytes or an error. Desktop follows the same two steps over IPC. Uncacheable images and explicit retries after a decode failure use the live path directly. HTTP caching stays disabled; grant replacement, removal and sign-out discard the affected previews.

The host caches the PR title, description and the metadata needed to display the PR, not the entire provider response. On open it checks that resource with the current grant. A matching ETag lets it use the SQLite copy without downloading the response body; a provider without a validator still needs a fresh read. Comments and approvals refresh independently of the source commit.

GitHub and iteration-backed Azure PRs can reuse complete file and commit lists for the same source, base and target even if the description or activity changes. GitLab revalidates each displayed file and commit page and can reuse its rows on a matching ETag. Display rows do not supply review evidence. GitHub commit reports and reviews that used Contents access need a separate permission check. Azure diff previews recheck access to the affected items. A provider denial never falls back to the denied content from cache.

On selection, the Files and Description tabs can show badges from the last matching display or the authorised list row. The host preview replaces those provisional badges; a description verdict belongs to the exact title, body and revision. The host can also send the saved overview's prose, scorecard, coverage, and counts by file rating and note kind. These counts describe the review that produced them, not a new inspection of the PR. For older reviews the host can reconstruct them from a matching cached listing and file reports. For GitLab, Azure and GitHub overviews that used Contents, the preview also requires a live read of the reviewed commit. It carries no conversation ID or individual file evidence. Only the final details enable review actions.

On the initial list load, each authorised provider page supplies selectable rows before its comparison, feedback and rating reads finish. The host enriches that same page rather than listing it again. A preview is not a successful refresh: the renderer discards unfinished rows on failure, and subsequent refreshes and polls keep the previous list until the new one is complete.

Only the selected repository polls for updates. Automatic refresh uses the same reads as manual refresh and skips a poll if the list is busy. Switching repositories or turning polling off discards any pending page result and stops pagination.

A PR missing from a page may just have moved. The workspace checks whether it's still open before closing its pane. If a refresh finds the revision already under review, that review continues. For an Azure PR with a long description, the workspace reads the PR itself because the list response can shorten the text.

On both hosts, removing a repository cancels any pending connection check for that address before removing its grant. A newer connection attempt supersedes an older one, but does not replace a working grant until validation succeeds.

On a details cache miss, the host reads commit and file lists in parallel. On GitHub it also overlaps up to three pages of each list when the provider advertises a last page. The [one-use handoff](packages/core/src/pulls/snapshots/patches.ts) keeps the patches that fit its budget. Review can start with those; workers share a page fetch for the rest and verify each patch against the evidence seen on open. Restored display data cannot issue a snapshot ticket.

If the host kept only the start of a complete GitHub or GitLab patch, workers in the same review can [fetch the full page together](packages/core/src/pulls/snapshots/full-patches.ts). The host retains at most one page (up to 2 MB) for later workers and checks each patch against its original hash. A standalone file review lists related files only if a finding needs checking; its blocks share that list, not the related source contents.

If GitLab itself omits a diff, the host tries to [rebuild it from the two commits](packages/core/src/diff/gitlab-change.ts) in the connected project. Both commits are part of the file fingerprint. Hodges won't rate a whole MR if it can't verify the full file and commit lists or read a diff for every eligible file. For a commit review it also checks the changed-line totals against [GitLab's commit statistics](packages/core/src/pulls/gitlab-diffs.ts).

When an Azure preview computes a diff, the host can keep [review evidence](packages/core/src/diff/azure-review-previews.ts) in session memory for one minute (four entries, complete patches up to 1 MB each). Reviewing the file checks the live PR stamp, changed-file entry and access to both applicable item versions before consuming it. The renderer never supplies review evidence or receives the whole-file context. Missing or expired evidence takes the normal live-read path; a provider denial is not a cache hit.

## Large files

File review coverage is independent of the renderer's preview budget. The host needs a complete **patch**, not necessarily both file versions. It uses a complete provider diff when available; otherwise it tries to reconstruct the change from revision-pinned file contents. Large raw revisions can be [compared in rolling line windows](packages/core/src/diff/streamed-patch.ts) without staging raw files on disk. This can yield a less compact but replayable patch. The fallback bounds retained patch text at 16 MiB and individual lines at 8 Mi UTF-16 code units; an exceeded budget leaves the file unavailable, not partially rated.

One file assessment takes up to 48,000 UTF-8 bytes or 1,600 diff lines, whichever comes first. The host [keeps adjacent hunks together](packages/core/src/review/files/chunks.ts) when they fit and splits longer hunks at line boundaries. A line too long for one block gets fragments with offsets into the original line. A complete patch that fits in one assessment uses the selected review length, even if the display preview was shortened.

For a larger patch, each block gets a short summary, area scores and findings checked against the original line numbers. To write one file explanation, the host [groups the block summaries](packages/core/src/review/files/block-summaries.ts) in source order. A group can hold up to 32 summaries and aims to stay within 24,000 UTF-8 bytes of JSON. Two long summaries can go together even if they exceed that target, so each pass can reduce the number left to combine.

The [file summary prompt](packages/core/src/copilot/prompts/file-summary.md) asks the model to explain shared effects once and cite the inputs for each paragraph. The host checks that every summary was cited. Scores and line notes come from the assessed blocks, not from this prose.

No completed file report is published until all blocks and their combined explanation succeed. Retry checkpoints belong to one session, repository, PR, revision, diff and set of review settings. A completed merge is reusable only with identical input summaries and lead model.

When model slots are free, a file can assess two blocks, or combine two independent summary groups at the same level, concurrently. The two-lane limit keeps one large file from queuing all its blocks ahead of other work. Each model call still acquires the normal session and host permits; results are combined in source order. A failed stage stops admitting blocks and waits for work already started before returning.

## Model runtimes and scheduling

Each review job reuses its own idle [SDK runtimes](packages/core/src/copilot/runtime.ts). Overlapping assessments use separate processes, even with one model: a hard timeout stops the process, not just its session. If a slot is free, a standalone file review starts its runtime while fetching and verifying the selected diff. A single-model PR review can do the same while rechecking a recent snapshot. Neither queues a warmup or opens a model session before the evidence is ready. A standalone GitHub review keeps the selected file's complete provider patch from its live listing rather than fetching the same page twice.

The [scheduler](packages/core/src/review/scheduler.ts) admits more file workers when the session limit rises, but a worker does not reserve a model slot while reading a diff. Each assessment must acquire both a session slot and a host slot. The SDK manages provider connections within the runtime. Hodges does not pool runtimes across jobs or accounts. Each assessment opens a fresh conversation only when its evidence is ready and has its own deadline; the job releases its runtimes when it ends. Supplying the host's evidence in the first message avoids a model round trip to request a diff.

The [timeout policy](packages/core/src/review/models/policy.ts) gives slow providers more time on retries without making every first attempt wait that long. The retry budget belongs to one assessment, not to the runtime or account. A format correction consumes the same budget as a fresh session and replaces the previous hard deadline. Chat, setup and standalone file request limits include the scheduled attempts and pauses; PR and commit reviews retain a separate whole-job cap.
