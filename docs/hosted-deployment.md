# Hosted deployment

Run these commands from the repository root:

```sh
docker build -t hodges .
docker run --rm -p 127.0.0.1:3000:3000 -v hodges-data:/var/lib/hodges hodges
```

Open `http://localhost:3000`. Without Docker, install the [local prerequisites and dependencies](../README.md#run-locally), run `bun run --cwd packages/web build`, then `bun start`. The server serves the UI and `/api` on the same origin. `HOST` and `PORT` change its bind address and port.

## Startup and activity logs

After the server binds its socket it prints `Hodges is listening on port 3000.` (or the configured port). This is the port inside the container; your `-p` mapping determines the port to open on the host. For a detached container, use `docker logs --tail 100 -f <container-name-or-id>`. Without Docker, use the server terminal.

Activity records are one JSON object per line. Match `started` and the final `outcome` using `source` and `operation` within a process. For example, `listReviewModels` followed by `failed` with `reason: "tls"` points to a certificate or trust-store problem rather than an empty catalogue. HTTP failures include the status when available. Reviews, chat and connection tests report stream failure or cancellation even after HTTP headers were sent. No individual tokens or progress chunks are logged.

These are operational logs, not an audit trail of who did what. They omit accounts, credentials, device codes, cookies, URLs, repository and file identifiers, model IDs, prompts, diffs, answers, and raw exception text. Container log retention is managed by your Docker logging driver. Configure reverse-proxy logs separately: in particular, don't record API query strings, headers or bodies.

## Reverse proxy

For remote access, serve HTTPS through a trusted reverse proxy. Set `PUBLIC_ORIGIN` for the Hodges server to the address users visit, for example `https://changes.example.com` (no path or trailing slash). Don't log request bodies, cookies or authorization headers.

Forward `Accept-Encoding` and preserve `Vary` and `Content-Encoding`. Hodges negotiates gzip for completed JSON responses (PR lists/details, file changes, reviews and model lists), normally from 1 KiB to 8 MiB. Browsers decode them automatically. Don't enable blanket proxy compression on `/api`: authentication, errors and event streams are intentionally excluded. Gzip reduces transfer bytes, not model tokens or generation time. It doesn't apply to desktop IPC or change requests sent to providers.

Disable proxy buffering for all three routes when the response is `text/event-stream`. Otherwise a review can appear stuck or an entire chat reply can arrive at once.

| Endpoint                         | What the browser receives                                        |
| -------------------------------- | ---------------------------------------------------------------- |
| `POST /api/connection`           | Sample connection-test text, then `done` or `error`.             |
| `POST /api/repositories/summary` | File review progress, then the final review (`done`) or `error`. |
| `POST /api/repositories/chat`    | For a streamed question: reply text, then `done` or `error`.     |

## Sessions and provider endpoints

An opaque HttpOnly, SameSite cookie identifies the session and is marked Secure for HTTPS. The server stores only a hash of that bearer in SQLite. The same cookie resumes its credentials, repository grants and completed reviews after a restart; no other session shares its cache. Sign-out deletes the session and its cached data. Removing a repository deletes its grant and cached data. Each session expires **one hour after creation**: requests, token renewal and restarts do not extend it. Expired records are pruned on startup and while the server runs. Pending device codes, snapshot tickets and running reviews do not resume.

`HODGES_DATA_DIR` selects a **private, persistent directory**, defaulting to `~/.hodges/server` for a local install or `/var/lib/hodges` in the image. Keep the named volume in the Docker examples when recreating the container. Use a single server process with a local filesystem; sharing this directory between replicas is unsupported.

Review preferences and saved repository URLs use a separate SQLite record identified by a signed, HttpOnly browser cookie. They remain available after sign-out or session expiry, and expire after a year without reading or saving preferences. Clearing the cookie disconnects that browser from its settings. This cookie cannot authenticate requests to repositories or restore credentials or reviews.

The server creates `hodges.sqlite` and a random `session.key`. It encrypts model credentials (including rotating GitHub refresh tokens) and repository grants with AES-256-GCM before writing them. Cached review text and source metadata/previews are **not encrypted by the application**; protect the volume and backups as private source data, using disk encryption if required. Never put this directory in source control or a web-served directory.

On POSIX the directory and key must be owned by the server account, with no group or other access (normally `0700` and `0600`). On Windows, startup uses Windows PowerShell to verify that the directory and key are owned by the server account, `SYSTEM` or the local `Administrators` group, and grant access only to those identities. This includes inherited permissions and permissions the directory grants to new files. If Hodges cannot verify the ACLs, it refuses to start. Use a private parent directory and correct the permissions in **Properties → Security → Advanced**; for an existing installation, keep the original key. Tightening permissions does not revoke any credentials that were already exposed.

To back up, stop the server and copy the whole directory, including its key and any SQLite journal files. Losing the key makes saved grants unrecoverable. To reset the instance, stop it and remove the whole directory or volume; users must sign in and reconnect repositories. Restoring an old backup can also restore grants or sessions revoked since that backup until their original expiry. Discard session data rather than rolling revocation back.

The host allows API-key connections to `https://api.openai.com/v1` and `https://api.anthropic.com` by default. To allow another trusted endpoint, such as an Azure deployment, add its exact base URL to `BYOK_BASE_URLS` (comma-separated). Do not allow arbitrary user-supplied destinations.

Before inviting people to use the instance, tell them which model providers your team permits for private source. A permitted endpoint is not consent to send every repository there. Share the [first-PR instructions](../USERGUIDE.md#open-a-pull-request) so readers know what a review sends and how to browse without starting one.

With Docker, setting variables in your shell is not enough. After setting `PUBLIC_ORIGIN` and, if needed, `BYOK_BASE_URLS` in your shell environment, pass them into the container instead of using the local-only example above:

```sh
docker run --rm -p 127.0.0.1:3000:3000 -v hodges-data:/var/lib/hodges --env PUBLIC_ORIGIN --env BYOK_BASE_URLS hodges
```

If you change these values, recreate the container. Without Docker, restart the server with the new environment.

If this instance needs its own GitHub sign-in registration, see the [publisher guide](github-app.md).
