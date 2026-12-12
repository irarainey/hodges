# Read a diagnostic log

[Turn on logging in Preferences](guide/preferences.md#diagnostics) before repeating the action that failed. Hodges doesn't keep a log of what happened before you turned it on.

## Find the output

**Windows app:** Look in the folder selected in **Diagnostics** (default `%USERPROFILE%\Hodges\log`). Each session has a timestamped folder containing `hodges.log`. Older sessions may have separate `main.log` and `renderer.log` files. Hodges stops writing at 32 MiB or 128 sessions per destination; it doesn't delete your files. Choose a new folder, or move old sessions out and select the folder again with **Browse…**, then save.

**Browser:** Ask the person running Hodges to check the server console. In Docker, `docker logs --tail 100 -f <container-name-or-id>` follows new entries. The browser workspace controls whether its events are logged; the Docker logging driver controls how long the output is kept. Turning logging off stops new entries, including those from work in progress. It doesn't erase previous output.

## Find the action

Start with the UTC time and the action you took. If a PR wouldn't open, look for `read PR details: failed`. The log uses the same action names for GitLab merge requests, so search for `PR`, not `MR`. In the Windows app, `desktop` is the process that talks to providers and `desktop interface` is the window. In the browser app, `server` is the host and `web` is the browser.

The `#` number pairs the start and end of **one operation from one source**. It's not a PR number: `desktop #8` and `desktop interface #8` can be unrelated. To follow one PR across actions, search for its `pr=` value instead. That label changes with each desktop log file. On the server it's separate for each workspace and changes on restart.

## A PR won't open, or a count looks wrong

`list open PRs` gives totals for the page. Open or refresh the PR, then check `read PR details` or `check PR status` for its individual counts. For example, `approvals=2 approvedByMe=no` means two approvals, neither yours. `unknown` is not zero; `2+` means at least two. On Azure, `azureReviewerList` and `azureViewerVote` help distinguish an incomplete list from an unknown vote.

`code=HODGES-PR-INVALID-DETAILS` means Hodges couldn't read part of the provider's response. It's not a provider status code. `field=commit.message` identifies the field, not its contents. For an Azure change, `changeInPage=2 changesInPage=3` identifies the second entry on that page; `originalPath=present` says the old path was supplied without printing it.

For **PR discussion unavailable** (**MR discussion unavailable** on GitLab), look for `read PR discussion`. The **Comments** tab won't appear if the discussion couldn't load. For **File comments unavailable**, look for `read PR inline comments` instead. Choose **Retry loading comments** for a temporary failure. If the diff changed, refresh the PR details first. Neither log entry includes comments or authors.

## A review is slow

For a PR review, start with `queue manual PR review` or `queue automatic PR review`. A `completed` queue entry means the request got a turn, not that the review finished. `read review snapshot` measures the time spent fetching or checking the changes.

Then look at `review execution`. Its clock starts on the host: `firstFileMs` is the time to the first file result, not the time since you clicked **Review again**. `totalMs` includes cleanup. `fileCacheHits` counts reused results; `fileAssessments` counts new assessments (a large file can have several); `sdkSends` counts requests to the model SDK. Calls can overlap, so don't add their durations.

`providerDurationMs` sums the call durations reported by the model provider; parallel calls can make it longer than `totalMs`. `inputTokens`, `outputTokens` and `cacheReadTokens` sum only the usage fields the SDK reports. A missing field is unknown, not zero. These counts are not a bill.

If all the files have finished but the overview hasn't, look for `combine PR review evidence`. On a large PR, several of these calls can run before `assess PR`. They combine completed reviews; they don't review the files again.

For those groups, `overviewSchemaSends` and `overviewTextSends` count requests in each format, including corrections. `overviewSchemaInvalid` and `overviewTextInvalid` count answers Hodges rejected during validation. `overviewSchemaFallbacks` counts retries without a schema because the provider did not support it.

The review entry also reports the selected models, recognised model names used, risk and finding counts, and the number of files listed and reviewed. Listed files include excluded formats; reviewed files include reused reviews. `fileListTruncated=1` means the provider's list was incomplete. A cancelled review may have only partial counts.

## An action reports an error

Read the final outcome. A review or chat can fail or be cancelled after HTTP reports success. The reverse can happen too: `handled=feedback:repository-access:403(2)` on a completed action means two optional reads were denied, not that the whole action failed. On a failed model list, `(tls)` points to a certificate or trust-store problem, not an empty list.

For a failed **model attempt**, check `modelTask`, `stage` and `retry`. `stage=model-call` means the SDK call failed; `stage=model-result` means Hodges received a reply but could not use it. `retry=0` is the first attempt. A later successful correction does not erase the earlier failure. For example, `rule=invalid-json` means the reply could not be parsed, while `rule=missing-scorecard` means JSON was read but the scores were absent. `providerStatus`, when present, is the status reported by the model provider, not the status sent to your browser.

On host errors, `exception` names a recognised exception class and `description` gives a known error message or a fixed explanation. `raisedAt` identifies a recognised Hodges file and line at the top of the stack. `observedAt` instead identifies where Hodges saw an error from elsewhere, not where the provider threw it. Unknown locations are omitted. Packaged Windows builds report a line in `runtime/main.mjs`; use the build version from the log header. `lastHandled` describes the most recent caught error alongside the counts, even when the overall action completed.

If you report a problem, share the relevant failure line rather than a network trace or a full transcript. Logs omit account identities, credentials, local installation paths, repository file paths, URLs, prompts, diffs, answers and raw exception text. Model names outside the list of recognised public names appear as `custom-or-unlisted`.

[Manage your saved work](guide/saved-work.md) · [Hosting and storage](local-data.md)
