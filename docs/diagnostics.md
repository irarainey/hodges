# Read a diagnostic log

[Turn on logging in Preferences](guide/preferences.md#diagnostics) before repeating the action that failed. Hodges doesn't keep a log of what happened before you turned it on.

## Find the output

**Windows app:** Look in the folder selected in **Diagnostics** (default `%USERPROFILE%\Hodges\log`). Each session has a timestamped folder containing `hodges.log`. Older sessions may have separate `main.log` and `renderer.log` files. Hodges stops writing at 32 MiB or 128 sessions per destination; it doesn't delete your files. Choose a new folder, or move old sessions out and select the folder again with **Browse…**, then save.

**Browser:** Ask the person running Hodges to check the server console. In Docker, `docker logs --tail 100 -f <container-name-or-id>` follows new entries. The browser workspace controls whether its events are logged; the Docker logging driver controls how long the output is kept. Turning logging off stops new entries, including those from work in progress. It doesn't erase previous output.

## Find the action

Start with the UTC time and the action you took. If a PR wouldn't open, look for `read PR details: failed`. The log uses the same action names for GitLab merge requests, so search for `PR`, not `MR`. In the Windows app, `desktop` is the process that talks to providers and `desktop interface` is the window. In the browser app, `server` is the host and `web` is the browser.

The `#` number pairs the start and end of **one operation from one source**. It's not a PR number: `desktop #8` and `desktop interface #8` can be unrelated. To follow one PR across actions, search for its `pr=` value instead. That label changes with each desktop log file. On the server it's separate for each workspace and changes on restart.

For a branch, start with the action rather than a PR number. `list repository branches` loads the picker, `check selected branch tip` checks for a push, and `compare branch to default` fetches changes against the configured target. `review branch` and `review branch file` are model reviews, not refreshes.

For [**Create PR…** or **Create MR…**](guide/pull-list.md#open-a-pull-or-merge-request), `generate request title and description` covers the whole draft request, including the branch checks. `summarise overview for request form` is the model step. After generation, look for `hand off external link` in the browser or `open provider page` on desktop. A completed handoff doesn't mean the page loaded or anyone submitted the request.

For [**Sources**](guide/review-order.md#trace-a-change-to-its-files), look for `toggle overview sources`. Choosing a path records `open overview source`; **Follow this change** records `follow overview change`. Trace the remaining steps with `next overview source`, `previous overview source` and `return to overview`. These events record navigation, not the heading, path or excerpt. Selecting a file doesn't mean its diff finished loading.

## A PR won't open, or a count looks wrong

`list open PRs` gives totals for the page. Open or refresh the PR, then check `read PR details` or `check PR status` for its individual counts. For example, `approvals=2 approvedByMe=no` means two approvals, neither yours. `unknown` is not zero; `2+` means at least two. On Azure, `azureReviewerList` and `azureViewerVote` help distinguish an incomplete list from an unknown vote.

`code=HODGES-PR-INVALID-DETAILS` means Hodges couldn't read part of the provider's response. It's not a provider status code. `field=commit.message` identifies the field, not its contents. For an Azure change, `changeInPage=2 changesInPage=3` identifies the second entry on that page; `originalPath=present` says the old path was supplied without printing it.

For **PR discussion unavailable** (**MR discussion unavailable** on GitLab), look for `read PR discussion`. The **Comments** tab won't appear if the discussion couldn't load. For **File comments unavailable**, look for `read PR inline comments` instead. Choose **Retry loading comments** for a temporary failure. If the diff changed, refresh the PR details first. Neither log entry includes comments or authors.

The PR total includes general discussion (`discussionComments` on `read PR discussion`). For file comments, `match file comments` shows how many the interface received (`returned`), how many matched changed files (`matched`) and how many had no matching path (`skipped`). `unplacedComments` on `read PR inline comments` counts threads and replies returned with a path but no confirmed location in this diff. They still count towards the file's speech bubble if the path matches.

For Azure DevOps, `azureMissingSpan` means no usable line range, `azureMissingIteration` means no confirmed revision for a range, and `azureOtherComparison` counts positions from a different comparison that can't be checked against the current one. `azureRestoredLines` counts comments and replies placed by comparing earlier pushes with the current one, including edits and renames.

On `read PR details`, compare `filesWithCommit` with `changedFiles` to see how many files have a confirmed commit link. These counts don't include paths, commit IDs or comment text.

## A review is slow

For a PR review, start with `queue manual PR review` or `queue automatic PR review`. A `completed` queue entry means the request got a turn, not that the review finished. This is separate from the [status bar's **queued** count](guide/review-order.md#read-the-status-bar), which measures model calls waiting for a slot. `read review snapshot` measures the time spent fetching or checking the changes.

To compare desktop builds, use the same commit, model, review settings and action in each. A full review and **Rewrite overview** do different work. Compare the timestamps of the host's `review PR: started` (or `review branch: started`) and the matching `review execution: started`. That gap measures setup before the review itself. Use `review execution: completed` for the review duration, not `application: completed`, which doesn't measure how long it took the window to become usable.

Then look at `review execution`. PR and branch runs both have an operation number: match it to `reviewRun` on each model attempt. `reviewScope=branch`, `branch-file` or `branch-overview-only` identifies branch work without logging the branch name. The clock starts on the host: `firstFileMs` is the time to the first file result, not the time since you clicked the review button. `totalMs` includes cleanup. `fileCacheHits` counts reused results; `fileAssessments` counts new assessments (a large file can have several); `sdkSends` counts requests to the model SDK. Calls can overlap, so don't add their durations.

`sourceReads` counts provider requests. Compare `snapshotReads`, `fileEvidenceReads` and `freshnessReads` to see whether Hodges was loading the comparison, checking file evidence or verifying that results were still current. Each has a matching `ReadMs` field (for example `freshnessReadMs`): these sum the time until response headers or fetch failure, not body processing or model time. Overlapping requests can add up to more than wall-clock time. On a prepared snapshot hit, `preparedSnapshotReads` and `preparedSnapshotReadMs` show the part already spent opening the PR. They are included in the snapshot figures and the read total; don't add them again.

### Why were files reviewed again?

If `fileCacheHits=0`, check `reviewScope` and `freshRequested`. `reviewScope=overview-only` means Hodges must reuse current file reviews or stop; `whole` means it can review files. A fresh request isn't proof that Hodges discarded saved work: it resets the file cache only for a rerun of an already reviewed head. The following counts explain individual file decisions without naming the files:

- `fileCacheBypassed`: the lookup missed after the requested reset.
- `fileCacheNotFound`: the lookup found no candidate for that file with the current review settings. This doesn't rule out older reviews saved for display.
- `fileCacheMismatch`: a candidate was found but didn't match the required inputs or wasn't eligible for reuse.
- `fileCacheNotChecked`: the review didn't use a file cache for this file, for example when explicitly reviewing a single file.

Excluded files and unreadable patches don't imply a cache miss. An interrupted review reports only decisions it reached.

On a whole-PR run, `fileCacheNoHistory` means there was no retained file history for that path. `fileCacheOtherProfile` means none of its history could confirm the current review settings and prompt instructions. `fileCacheEvidenceChanged` means the patch or review context didn't match, and `fileCacheCheckRequired` means a previous finding needs checking again. These counts explain misses above; don't add them to the miss total. A new commit can trigger a whole-PR update that verifies every eligible file but reuses unchanged reviews. Only `reviewScope=commit` refers to a review of that commit's own changes.

### Compare model calls and usage

To track first-pass success, divide `fileFirstPassAccepted` by `fileFirstPassAttempts` across comparable runs. These count initial SDK sends for individual file or block drafts, once per reviewer. Cached results, corrections, fresh-session retries, finding checks and combining drafts or blocks don't count. An overview-only run has no file drafts and no rate.

`providerDurationMs` sums the call durations reported by the model provider; parallel calls can make it longer than `totalMs`. `inputTokens`, `outputTokens` and `cacheReadTokens` sum only the usage fields the SDK reports. A missing field is unknown, not zero. These counts are not a bill.

### Why is the overview still running?

If all the files have finished but the overview hasn't, look for `combine review evidence`. On a large review, several of these calls can run before `assess PR` or `assess branch`. They combine completed reviews; they don't review the files again. `overviewGroupCacheHits` counts groups reused without another model call, including groups of earlier summaries. A hit does not skip the final overview.

`overviewGroupMs` measures elapsed time checking whether grouping is needed and combining any groups. It counts overlapping calls once. `overviewWriteMs` measures the final assessment, including any wait for a model slot, retries or panel reconciliation. Compare these fields across similar runs rather than summing individual model call durations.

Compare `overviewWriteMs` with `overviewWriteInputTokens`, `overviewWriteOutputTokens` and `overviewWriteCacheReadTokens` to see how much text the final `assess PR` calls processed or produced. These are subsets of the review totals, including final-assessment retries but excluding file reviews and evidence grouping. An absent count means the SDK did not report it.

To see what Hodges sent for the final overview, compare `overviewWriteInstructionBytes` (system instructions), `overviewWriteEvidenceBytes` (the evidence JSON) and `overviewWriteOtherBytes` (the rest of the messages, including optional guidance, reviewer drafts and corrections). `overviewWriteGroupedBytes` measures the grouped outcomes **within** the evidence; don't add it to the total. These UTF-8 byte counts include each fresh session, but don't count the original evidence again when a session receives a correction. They measure Hodges input, not provider tokens or time spent generating the answer. No prompt or evidence text is logged.

The evidence total splits into `overviewWriteGroupedBytes`, `overviewWriteChangeBytes` (file examples, including any raw diffs), `overviewWriteSourceBytes` (post-change source), and `overviewWriteMetadataBytes` (everything else, including JSON field names and separators). `overviewChangeCount` is the accepted number of meaningful changes, not the number of files or findings.

For those groups, `overviewSchemaSends` and `overviewTextSends` count requests in each format, including corrections. `overviewSchemaInvalid` and `overviewTextInvalid` count answers Hodges rejected during validation. `overviewSchemaFallbacks` counts retries without a schema because the provider did not support it.

The review entry also reports the selected models, recognised model names used, risk and finding counts, and the number of files listed and reviewed. Listed files include excluded formats; reviewed files include reused reviews. `fileListTruncated=1` means the provider's list was incomplete. A cancelled review may have only partial counts.

## An action reports an error

`review-superseded` means the inputs changed before Hodges could publish the PR review. It is not a provider outage or a model formatting failure. Refresh the PR and review the current changes; matching file and group results may be reused.

Read the final outcome. A review or chat can fail or be cancelled after HTTP reports success. The reverse can happen too: `handled=feedback:authorization:403(2)` on a completed action means two optional reads were denied, not that the whole action failed. On a failed model list, `(tls)` points to a certificate or trust-store problem, not an empty list.

On a repository read, `providerStatus` is the upstream HTTP status. For example, `providerStatus=403` with `(rate_limit)` means GitHub asked Hodges to wait, not that access was denied. `(authentication)` points to a rejected credential, `(authorization)` to missing access, and `(repository-service)` to a 5xx from the repository provider. See [repository recovery steps](guide/repository-access.md#if-a-repository-read-fails). No raw provider error bodies or headers are logged.

For a failed **model attempt**, check `modelTask`, `stage` and `retry`. `stage=model-call` means the SDK call failed; `stage=model-result` means Hodges received a reply but could not use it. `retry=0` is the first attempt. A later successful correction does not erase the earlier failure. For example, `rule=invalid-json` means the reply could not be parsed, while `rule=missing-scorecard` means JSON was read but the scores were absent. `providerStatus`, when present, is the status reported by the model provider, not the status sent to your browser.

To see whether a failure recovered, find terminal `model attempt` lines with the same `reviewRun` and `assessment`. `reviewRun` is the host's `#` number for `review execution`; assessment numbers start again for each run. Each reviewer and reconciliation has its own assessment. For example, a failed `retry=0 attemptKind=initial` followed by a completed `retry=1 attemptKind=format-correction` means the same session corrected the response. `fresh-session` means Hodges started a new session; `schema-fallback` means it retried without a response schema. For file work, `fileOrdinal` is the one-based position among eligible files in that run, not a filename or a persistent ID.

On host errors, `exception` names a recognised exception class and `description` gives a known error message or a fixed explanation. `raisedAt` identifies a recognised Hodges file and line at the top of the stack. `observedAt` identifies where Hodges saw an error from elsewhere, not where the provider threw it. Packaged Windows builds can omit both locations when the bundled file isn't recognised. Use the build version in the log header and the action and failure fields instead. `lastHandled` describes the most recent caught error, even when the overall action completed.

For rejected review prose, `field` distinguishes `summary`, `score-reason` and `finding-comment`. For example, `field=score-reason rule=unbalanced-backticks` means a score explanation had an unmatched backtick, not that the JSON was unreadable. For scorecard errors, look for the rule and, when known, `scoreArea`: `scoreArea=correctness rule=score-reason-length` means the correctness reason was too long. `rule=scorecard-extra-area` means a key was unexpected; the log never prints that key or the rejected text.

For an overview, `rule=missing-evidence` can mean the model omitted a completed review, returned invalid references or left a section without a reviewed source. It doesn't necessarily mean a provider failed to return a diff.

For `summary-word-limit`, compare `actualWords` with `allowedWords`. Both refer to the displayed summary, including Hodges' opening when present but excluding source lists and excerpts. The writer gets a separate budget for its own text, with room for headings and a target below the maximum. Description checks distinguish an unrecognised verdict, a malformed explanation, a reason that's too long or poorly formatted, an invalid note, and copied wording without logging any of the text.

If you report a problem, share the relevant failure line rather than a network trace or a full transcript. Logs omit account identities, credentials, local installation paths, repository file paths, URLs, prompts, diffs, answers and raw exception text. Model names outside the list of recognised public names appear as `custom-or-unlisted`.

[Manage your saved work](guide/saved-work.md) · [Hosting and storage](local-data.md)
