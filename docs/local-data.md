# Local data and logs

This page is for people hosting the browser app, whether [with Docker](../DEVELOPERGUIDE.md#run-with-docker) or [from source](../DEVELOPERGUIDE.md#run-locally). For the Windows app or the effects of signing out, see [Manage your saved work](guide/saved-work.md).

## Diagnostic logging

Hodges writes no application logs by default, including at startup. Enable **Preferences → Developer → Write diagnostic logs** and save in the browser workspace you want to troubleshoot. In Docker, `docker logs --tail 100 -f <container-name-or-id>` streams new entries. Without Docker, use the server terminal. The hosted app does not open a log file. Turning logging off stops output for that workspace, including further events from running jobs; it does not erase earlier console output.

Each line has a UTC timestamp, level, source, operation number and outcome. For example, `list review models: failed` with `(tls)` points to a certificate or trust-store problem rather than an empty catalogue. Server and renderer events both reach the server console. HTTP failures include the status when available. Reviews, chat and connection tests report stream failure or cancellation even after HTTP headers were sent. No individual tokens or progress chunks are logged.

These are operational logs, not an audit trail of who did what. They omit account identities, credentials, device codes, cookies, URLs, repository and file identifiers, custom deployment names, prompts, diffs, answers and raw exception text. Repository operations identify the provider and account configuration. The [diagnostics guide](guide/preferences.md#record-diagnostics) explains validation fields and handled exceptions. Container log retention is managed by your Docker logging driver.

For slow reviews, find `review execution` in the host output. `firstFileMs` measures time to the first file result; `totalMs` includes cleanup. Counts such as `fileCacheHits`, `sdkSends` and `formatRetries` distinguish reuse from additional model work. UI records also distinguish a rejected result, a diff editor fallback, and failures copying a sign-in code or saving device settings. They never include the value involved.

The renderer's `queue` entry distinguishes a manual review from an automatic one and times the wait for a slot. The host times the PR or commit snapshot separately. The `review execution` line gives the initial concurrency limit, selected models and recognised public model names used. For a PR or commit it includes file and commit counts once the snapshot is available. `filesListed` includes excluded files; `filesReviewed` includes cache hits. `fileListTruncated=1` means the listing was incomplete, even if every eligible file in it was reviewed.

For one slow file, `fileAssessments` counts blocks that needed a new assessment, not individual model calls. `check review finding` is a separate pass. Calls can overlap, so adding their durations does not give the elapsed review time; use `totalMs` for that. The logs do not identify which file a call belongs to.

## Serving behind a reverse proxy

Set `PUBLIC_ORIGIN` on the server to the exact HTTPS origin users open, such as `https://hodges.example.com` (no path or trailing slash). Hodges uses it to check request origins and mark cookies Secure, even when the proxy talks to the server over HTTP.

If the browser UI is slow to download, enable compression for static JavaScript and CSS at the proxy. The API already negotiates gzip for eligible JSON responses, including file diffs. Leave `text/event-stream` unbuffered and uncompressed so review progress and chat replies arrive as they happen. Compression reduces bytes sent to the browser; it doesn't shorten repository reads or model calls.

## Sessions and storage

An opaque HttpOnly, SameSite cookie identifies the session and is marked Secure for HTTPS. The server stores only a hash of that bearer in SQLite. The same cookie resumes its credentials, repository grants and completed reviews after a restart; no other session shares its cache. Sign-out deletes the session and its cached data. Removing a repository deletes its grant and cached data. Each session expires **one hour after creation**: requests, token renewal and restarts do not extend it. Expired records are pruned on startup and while the server runs.

Running reviews, unfinished block checkpoints, pending device codes and snapshot tickets do not survive a restart. If you review an Azure DevOps file within a minute of opening its diff, the host can reuse the evidence once from session memory. It still checks the revision and access to the relevant file versions. That temporary copy is separate from cached display previews in SQLite.

`HODGES_DATA_DIR` selects a **private, persistent directory**, defaulting to `~/.hodges/server` for a local install or `/var/lib/hodges` in the image. Keep the named volume in the Docker examples when recreating the container. Use a single server process with a local filesystem; sharing this directory between replicas is unsupported.

Review preferences, saved repository URLs and their applied PR filters (including author and title text) use a separate SQLite record identified by a signed, HttpOnly browser cookie. They remain available after sign-out or session expiry, and expire after a year without reading or saving preferences. Clearing the cookie disconnects that browser from its settings. This cookie cannot authenticate requests to repositories or restore credentials or reviews.

The server creates `hodges.sqlite` and a random `session.key`. It encrypts model credentials (including rotating GitHub refresh tokens) and repository grants with AES-256-GCM before writing them. **Hodges does not encrypt review text, conversations, cached source or workspace preferences** (including repository addresses, filters and custom review guidance). Protect the volume and backups as private source data, using disk encryption if required. Never put this directory in source control or a web-served directory.

`HODGES_DATA_DIR` does not relocate the model runtime. The server account also needs a writable home directory: each SDK runtime gets a temporary working directory under `~/.hodges/runtime`, removed when the runtime shuts down. It is not needed to restore a session.

On POSIX the directory and key must be owned by the server account, with no group or other access (normally `0700` and `0600`). On Windows, startup uses Windows PowerShell to verify that the directory and key are owned by the server account, `SYSTEM` or the local `Administrators` group, and grant access only to those identities. This includes inherited permissions and permissions the directory grants to new files. If Hodges cannot verify the ACLs, it refuses to start. Use a private parent directory and correct the permissions in **Properties → Security → Advanced**; for an existing installation, keep the original key. Tightening permissions does not revoke any credentials that were already exposed.

To back up, stop the server and copy the whole directory, including its key and any SQLite journal files. Losing the key makes saved grants unrecoverable. To reset the instance, stop it and remove the whole directory or volume; users must sign in and reconnect repositories. Restoring an old backup can also restore grants or sessions revoked since that backup until their original expiry. Discard session data rather than rolling revocation back.

## Model provider endpoints

The browser version allows API-key connections to `https://api.openai.com/v1` and `https://api.anthropic.com` by default. To use another trusted endpoint, such as an Azure deployment, set `BYOK_BASE_URLS` to its exact base URL (comma-separated for multiple endpoints). Use only providers approved for your repository's contents. See [What a review shares](guide/first-review.md#what-a-review-shares) before reviewing private code.

With Docker, set `BYOK_BASE_URLS` in your shell and insert `--env BYOK_BASE_URLS` **before the image name** in the [run command](../DEVELOPERGUIDE.md#run-with-docker). Recreate the container for changes to take effect. Without Docker, restart the local server with the new environment. The variable contains endpoint URLs, not credentials; enter the provider API key in Hodges.
