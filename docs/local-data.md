# Local data and logs

This page is for people hosting the browser app, whether [with Docker](../DEVELOPERGUIDE.md#run-with-docker) or [from source](../DEVELOPERGUIDE.md#run-locally). For the Windows app or the effects of signing out, see [Manage your saved work](guide/saved-work.md).

## Diagnostic logging

Hodges writes no application logs by default, including at startup. A browser workspace can opt in to server-console logging; it can't turn logging on for other visitors. See [Read a diagnostic log](diagnostics.md) for the Docker command, retention and examples of failure and timing entries.

## Serving behind a reverse proxy

Set `PUBLIC_ORIGIN` on the server to the exact HTTPS origin users open, such as `https://hodges.example.com` (no path or trailing slash). Hodges uses it to check request origins and mark cookies Secure, even when the proxy talks to the server over HTTP.

If the browser UI is slow to download, enable compression for static JavaScript and CSS at the proxy. The API already negotiates gzip for eligible JSON responses, including file diffs. Leave `text/event-stream` unbuffered and uncompressed so review progress and chat replies arrive as they happen. Compression reduces bytes sent to the browser; it doesn't shorten repository reads or model calls.

## Sessions and storage

A session cookie lets the same browser resume an unexpired session after a server restart. The cookie is HttpOnly and SameSite, and Secure over HTTPS. SQLite stores only a hash of its value. Each session has its own credentials, repository access and review cache. Signing out deletes the session and its cached data. Removing one repository deletes its access and cached data, not the rest of the session. Sessions expire **one hour after creation**, even if you're still using them. The server removes expired records on startup and while running.

Running reviews, unfinished block checkpoints, pending device codes and snapshot tickets do not survive a restart. If you review an Azure DevOps file within a minute of opening its diff, the host can reuse the evidence once from session memory. It still checks the revision and access to the relevant file versions. That temporary copy is separate from cached display previews in SQLite.

`HODGES_DATA_DIR` selects a **private, persistent directory**, defaulting to `~/.hodges/server` for a local install or `/var/lib/hodges` in the image. Keep the named volume in the Docker examples when recreating the container. Use a single server process with a local filesystem; sharing this directory between replicas is unsupported.

Hodges stores workspace preferences separately from the sign-in session. These include repository addresses and each repository's PR filters and sort order. A signed, HttpOnly cookie lets the browser retrieve those settings after sign-out or session expiry. They expire after a year without reading or saving preferences. Clearing the cookie disconnects the browser from its settings. The cookie cannot grant repository access or restore reviews.

The server creates `hodges.sqlite` and a random `session.key`. It encrypts model credentials (including rotating GitHub refresh tokens) and repository grants with AES-256-GCM before writing them. **Hodges does not encrypt review text, conversations, cached source or workspace preferences** (including repository addresses, filters and custom review guidance). Protect the volume and backups as private source data, using disk encryption if required. Never put this directory in source control or a web-served directory.

`HODGES_DATA_DIR` does not relocate the model runtime. The server account also needs a writable home directory: each SDK runtime gets a temporary working directory under `~/.hodges/runtime`, removed when the runtime shuts down. It is not needed to restore a session.

On POSIX the directory and key must be owned by the server account, with no group or other access (normally `0700` and `0600`). On Windows, startup uses Windows PowerShell to verify that the directory and key are owned by the server account, `SYSTEM` or the local `Administrators` group, and grant access only to those identities. This includes inherited permissions and permissions the directory grants to new files. If Hodges cannot verify the ACLs, it refuses to start. Use a private parent directory and correct the permissions in **Properties → Security → Advanced**; for an existing installation, keep the original key. Tightening permissions does not revoke any credentials that were already exposed.

To back up, stop the server and copy the whole directory, including its key and any SQLite journal files. Losing the key makes saved grants unrecoverable. To reset the instance, stop it and remove the whole directory or volume; users must sign in and reconnect repositories. Restoring an old backup can also restore grants or sessions revoked since that backup until their original expiry. Discard session data rather than rolling revocation back.

## Model provider endpoints

The browser version allows API-key connections to `https://api.openai.com/v1` and `https://api.anthropic.com` by default. To use another trusted endpoint, such as an Azure deployment, set `BYOK_BASE_URLS` to its exact base URL (comma-separated for multiple endpoints). Use only providers approved for your repository's contents. See [What a review shares](guide/first-review.md#what-a-review-shares) before reviewing private code.

With Docker, set `BYOK_BASE_URLS` in your shell and insert `--env BYOK_BASE_URLS` **before the image name** in the [run command](../DEVELOPERGUIDE.md#run-with-docker). Recreate the container for changes to take effect. Without Docker, restart the local server with the new environment. The variable contains endpoint URLs, not credentials; if the endpoint needs an API key, enter it in Hodges.
