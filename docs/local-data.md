# Local data and logs

This page is for people hosting the browser app, whether [with Docker](../DEVELOPERGUIDE.md#run-with-docker) or [from source](../DEVELOPERGUIDE.md#run-locally). For the Windows app or the effects of signing out, see [Manage your saved work](guide/saved-work.md).

## Diagnostic logging

Hodges writes no application logs by default, including at startup. A browser workspace can opt in to server-console logging; it can't turn logging on for other visitors. See [Read a diagnostic log](diagnostics.md) for the Docker command, retention and examples of failure and timing entries.

## Serving behind a reverse proxy

Set `PUBLIC_ORIGIN` on the server to the exact HTTPS origin users open, such as `https://hodges.example.com` (no path or trailing slash). Hodges uses it to check request origins and mark cookies Secure, even when the proxy talks to the server over HTTP.

If the browser UI is slow to download, enable compression for static JavaScript and CSS at the proxy. The API already negotiates gzip for eligible JSON responses, including file diffs. Leave `text/event-stream` unbuffered and uncompressed so review progress and chat replies arrive as they happen. Compression reduces bytes sent to the browser; it doesn't shorten repository reads or model calls.

## Sessions and storage

Sessions expire **one hour after creation**, even if you're still using them. The server removes expired records on startup and while running. Each session has its own credentials, repository access and review cache. Signing out deletes the session and its cached data. Removing one repository deletes its access and cached data, not the rest of the session.

The same browser can resume an unexpired session using its session cookie. The cookie is HttpOnly and SameSite, and Secure over HTTPS. SQLite stores only a hash of its value.

Restarting the server stops active reviews and discards unfinished work, pending sign-in codes and temporary copies of diffs. Completed reviews and saved previews remain available if the session is still valid. [Removing a model provider endpoint](#model-provider-endpoints) can end a session early.

`HODGES_DATA_DIR` selects a **private, persistent directory**, defaulting to `~/.hodges/server` for a local install or `/var/lib/hodges` in the image. Keep the named volume in the Docker examples when recreating the container. Use a single server process with a local filesystem; sharing this directory between replicas is unsupported.

Hodges stores workspace preferences separately from the sign-in session. These include repository addresses, followed branches, comparison targets, review guidance, PR filters and sort order. A signed, HttpOnly cookie lets the browser retrieve those settings after sign-out or session expiry. They expire after a year without reading or saving preferences. Clearing the cookie disconnects the browser from its settings. The cookie cannot grant repository access or restore reviews.

Theme, zoom, [sidebar list visibility and divider positions](guide/pull-list.md#choose-which-lists-to-show) are stored in the browser itself. Restoring the server's data directory doesn't restore a browser's layout.

### Protect the data directory

The server creates `hodges.sqlite` and a random `session.key`. It encrypts model credentials (including rotating GitHub refresh tokens) and repository grants with AES-256-GCM before writing them. **Hodges does not encrypt saved reviews, conversations, cached source or workspace preferences.** Protect the volume and backups as private source data, using disk encryption if required. Never put this directory in source control or a web-served directory.

`HODGES_DATA_DIR` does not relocate the model runtime. The server account also needs a writable home directory: each SDK runtime gets a temporary working directory under `~/.hodges/runtime`, removed when the runtime shuts down. It is not needed to restore a session.

On POSIX the directory and key must be owned by the server account, with no group or other access (normally `0700` and `0600`). On Windows, startup uses Windows PowerShell to verify that the directory and key are owned by the server account, `SYSTEM` or the local `Administrators` group, and grant access only to those identities. This includes inherited permissions and permissions the directory grants to new files. If Hodges cannot verify the ACLs, it refuses to start. Use a private parent directory and correct the permissions in **Properties → Security → Advanced**; for an existing installation, keep the original key. Tightening permissions does not revoke any credentials that were already exposed.

### Back up or reset the server

To back up, stop the server and copy the whole directory, including its key and any SQLite journal files. Without the key, Hodges can't recover saved credentials. Restoring a backup can bring back cleared reviews or undo a sign-out or repository removal in Hodges if the saved session hasn't expired. It can't make a token revoked at GitHub, GitLab or Azure DevOps valid again.

To start fresh in **one browser session**, use [**Preferences → Diagnostics → Clear local review data…**](guide/preferences.md#diagnostics). This keeps the user's sign-in, repository connections and preferences. It doesn't affect anyone else's session or require a server restart.

To reset **the entire instance**, stop the server and remove its data directory or volume. This deletes saved reviews, chats, preferences and connections for everyone on that instance. Users will need to sign in and connect their repositories again.

## Model provider endpoints

GitHub Copilot sign-in doesn't need a custom endpoint. For direct provider connections, the server allows `https://api.openai.com/v1` and `https://api.anthropic.com` by default. To allow any other endpoint, including an Azure deployment or an endpoint without an API key, set `BYOK_BASE_URLS` to its exact base URL (comma-separated for multiple endpoints). Allow only providers you trust with [the data a review sends](guide/first-review.md#what-a-review-shares).

`localhost` means the Hodges server (or its container in Docker), not the user's browser. A provider on another host needs an HTTPS address the server can reach.

**Before removing an endpoint**, tell affected users to copy any reviews or chats they want to keep. If their provider URL is no longer allowed after the restart, the server deletes their session, including repository connections, reviews and chats, the next time it checks that session. Workspace preferences stay saved.

With Docker, set `BYOK_BASE_URLS` in your shell and insert `--env BYOK_BASE_URLS` **before the image name** in the [run command](../DEVELOPERGUIDE.md#run-with-docker). Recreate the container for changes to take effect. Without Docker, restart the local server with the new environment. The variable contains endpoint URLs, not credentials; if the endpoint needs an API key, enter it in Hodges.
