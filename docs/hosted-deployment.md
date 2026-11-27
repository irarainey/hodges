# Hosted deployment

Run these commands from the repository root:

```sh
docker build -t hodges .
docker run --rm -p 127.0.0.1:3000:3000 hodges
```

Open `http://localhost:3000`. Without Docker, install the [local prerequisites and dependencies](../README.md#run-locally), run `bun run --cwd packages/web build`, then `bun start`. The server serves the UI and `/api` on the same origin. `HOST` and `PORT` change its bind address and port.

## Reverse proxy

For remote access, serve HTTPS through a trusted reverse proxy. Set `PUBLIC_ORIGIN` for the Hodges server to the address users visit, for example `https://changes.example.com` (no path or trailing slash). Don't log request bodies, cookies or authorization headers.

Forward `Accept-Encoding` and preserve `Vary` and `Content-Encoding`. Hodges negotiates gzip for completed JSON responses (PR lists/details, file changes, reviews and model lists), normally from 1 KiB to 8 MiB. Browsers decode them automatically. Don't enable blanket proxy compression on `/api`: authentication, errors and event streams are intentionally excluded. Gzip reduces transfer bytes, not model tokens or generation time. It doesn't apply to desktop IPC or change requests sent to providers.

Disable proxy buffering for **both** server-sent event streams. Otherwise the operation may run while the browser shows no progress until it finishes.

| Endpoint                         | What the browser receives                                        |
| -------------------------------- | ---------------------------------------------------------------- |
| `POST /api/connection`           | Sample connection-test text, then `done` or `error`.             |
| `POST /api/repositories/summary` | File review progress, then the final review (`done`) or `error`. |

## Sessions and provider endpoints

An opaque HttpOnly, SameSite cookie identifies the session and is marked Secure for HTTPS. Model credentials and repository grants stay in server memory, separate for each session. Sessions expire one hour after creation; sign-out or a server restart also clears them. Durable sessions and sharing sessions across replicas are not supported; they would require encrypted storage with expiry.

The host allows API-key connections to `https://api.openai.com/v1` and `https://api.anthropic.com` by default. To allow another trusted endpoint, such as an Azure deployment, add its exact base URL to `BYOK_BASE_URLS` (comma-separated). Do not allow arbitrary user-supplied destinations.

With Docker, setting variables in your shell is not enough. After setting `PUBLIC_ORIGIN` and, if needed, `BYOK_BASE_URLS` in your shell environment, pass them into the container instead of using the local-only example above:

```sh
docker run --rm -p 127.0.0.1:3000:3000 --env PUBLIC_ORIGIN --env BYOK_BASE_URLS hodges
```

If you change these values, recreate the container. Without Docker, restart the server with the new environment.

If this instance needs its own GitHub sign-in registration, see the [publisher guide](github-app.md).
