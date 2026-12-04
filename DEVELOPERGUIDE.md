# Hodges developer guide

To work on Hodges, [run it locally](#run-locally). To host the browser version without a development checkout, [use the published Docker image](#run-with-docker). If you want to review a pull request rather than build the app, start with the [user guide](USERGUIDE.md).

## Where instructions belong

| Audience                                   | Source                                                                                                                                                                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| People and coding agents developing Hodges | [Contributor instructions](AGENTS.md), [development context](CONTEXT.md), and [path-specific rules](.github/instructions). The [architecture map](ARCHITECTURE.md) and [decisions](DECISIONS.md) explain what implementations must preserve. |
| Models invoked by Hodges                   | The [prompt builder](packages/core/src/copilot/prompts.ts) composes the [runtime templates](packages/core/src/copilot/prompts). Reviews receive these instructions and host-supplied evidence, not the contributor docs as instructions.     |
| People using or hosting Hodges             | The [user guide](USERGUIDE.md) covers reviewing a change; [local data and logs](docs/local-data.md) covers hosting. These guides are not model input.                                                                                        |

## Run locally

Install the Bun version pinned in [`package.json`](package.json) and Node 24 LTS. From the repository root, run `bun install --frozen-lockfile`, then choose how to launch the app:

| Command           | What it starts                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `bun run dev`     | Web UI at `http://localhost:5173` and API at `127.0.0.1:3000`. Press **Ctrl+C** to stop both. |
| `bun run desktop` | Builds the same UI and opens it in Electron.                                                  |

In VS Code, open the repository root and install dependencies as above. In **Run and Debug**, choose **Desktop** or **Website** and press **F5**. Desktop launches Electron with the main-process debugger. Website starts both dev servers and opens Edge when Vite is ready. Stop the website's terminal launch with **Shift+F5** to stop its servers and browser session.

The model connection and read-only repository access are separate. See [Set up your account connection](docs/guide/setup.md) and [Connect a repository](docs/guide/repository-access.md). [GitHub App registration](docs/github-app.md) is only needed if your build uses a different GitHub App.

## Check a change

From the repository root, run `bun run check` to lint, test and build in order. It stops at the first failure. Run the type check and SDK smoke test separately:

```sh
bun run typecheck
bun run sdk:smoke
```

For file-review performance changes, the [file throughput tests](packages/core/test/review/files/file-throughput.test.ts) count provider reads and simultaneous model calls against a simulated GitHub PR. The [Azure preview test](packages/server/test/review/azure-preview-handoff.test.ts) checks that opening and reviewing a diff avoids duplicate downloads without bypassing a revoked permission. Neither measures live model latency.

## Run with Docker

Use Docker with Linux containers. Choose one of these routes:

**Run the [public Docker image](https://github.com/irarainey/hodges/pkgs/container/hodges).** No checkout, Bun installation, GitHub login or personal access token is needed to pull the image:

```sh
docker pull ghcr.io/irarainey/hodges:latest
docker run -d --rm --name hodges -p 127.0.0.1:3000:3000 -v hodges-data:/var/lib/hodges ghcr.io/irarainey/hodges:latest
```

To pin a published build, replace `latest` in both commands with a version tag listed on the image's package page. To try a version that hasn't been published, build from source instead.

**Build from source.** To run the code in your checkout, use these commands from the directory containing the `Dockerfile`:

```sh
docker build -t hodges:local .
docker run -d --rm --name hodges -p 127.0.0.1:3000:3000 -v hodges-data:/var/lib/hodges hodges:local
```

Open [http://localhost:3000](http://localhost:3000). The port mapping limits access to your machine. For diagnostics, enable **Preferences → Diagnostics → Write diagnostic logs** in the browser and run `docker logs -f hodges`. Run `docker stop hodges` to stop and remove the container. Both routes reuse the `hodges-data` volume, so recreating the container doesn't discard settings or end an unexpired session. [Local data and logs](docs/local-data.md) explains what the volume contains and how to configure model endpoints.

## Package a release

Windows packages and Docker images use the `version` in the root [`package.json`](package.json). See [Windows packaging](docs/windows-packaging.md#build-the-windows-packages) to build a signed APPX or portable ZIP. Publishing a GitHub release or running **Build and Publish Docker Image** manually pushes both the version tag and `latest`. A GitHub release tag must match the version; a leading `v` is also accepted and preserved as an extra image tag.

## How the app fits together

See the [architecture map](ARCHITECTURE.md) for how the web and desktop apps work, and the [decision index](DECISIONS.md) for design constraints.

Changing `name` in [`app.config.json`](app.config.json) renames the application, not just its display label. It also changes the desktop app identity and the device keys used for theme, layout and legacy settings migration. Plan how to carry those over for existing users. The `@workspace/*` imports do not change.

See the [shared contracts](packages/core/src/contracts/api.ts) for the request and result types. `GET /api/auth` returns connection status and display details, never tokens or API keys. `PUT /api/auth` starts a new session and discards the old session's grants, reviews and chats; it is not an in-place credential update. `DELETE /api/auth` signs out. `POST /api/connection` tests the model connection rather than reviewing a PR.

### Review prompts

The [prompt builder](packages/core/src/copilot/prompts.ts) gives assessments and [review chat](packages/core/src/copilot/prompts/review-chat.md) the same read-only boundary. File, PR and commit assessments use the [pair-programmer guidance](packages/core/src/copilot/prompts/pair-programmer.md) and must return prose explanations, not code or commands. Chat shares that guidance but may show a short example in response to an engineering question. It cannot run the example or inspect the repository on demand.

The [review length setting](docs/guide/preferences.md#choose-the-length-and-focus) controls how much room file, commit and PR summaries get. Larger commits and PRs get more room automatically; scorecards and line notes have separate limits.

Start with the [PR prompt](packages/core/src/copilot/prompts/pull-request.md) or [file prompt](packages/core/src/copilot/prompts/file-review.md). Both use the [shared instructions](packages/core/src/copilot/prompts/review.md) and the relevant rubric: [code](packages/core/src/copilot/prompts/risk-rubric.md), [document](packages/core/src/copilot/prompts/document-rubric.md), [configuration](packages/core/src/copilot/prompts/configuration-rubric.md) or [mixed changes](packages/core/src/copilot/prompts/mixed-rubric.md). The [scoring rule](packages/core/src/review/reports/risk.ts), not the model, applies the weights and converts area scores to a rating. Reviews receive host-supplied evidence with the first request and have no tools. Only the [connection test](packages/core/src/copilot/prompts/connection-test.md) calls `get_pr_diff`, on a fixed sample. Restart the local server or rebuild the Docker image or desktop app after editing prompts.

### Copilot runtime

The [core adapter](packages/core/src/copilot/service.ts) uses `@github/copilot-sdk`, pinned in the [core manifest](packages/core/package.json). Upstream deprecated it in favour of `@microsoft/copilot-sdk`; don't silently substitute the successor. Keep the matching optional platform package installed: it contains the CLI runtime. No separate CLI login or download is needed.

Bun hosts the SDK on the web server and in Docker; Electron uses its built-in Node main process. `bun run sdk:smoke` exercises the real SDK, platform CLI, tool calls and streamed text in an isolated temporary directory with a loopback provider and dummy key. It doesn't use your account or contact a live model provider.

Run `bun run bench:batch` to compare individual file calls with small batches using the real SDK and a loopback provider. It checks which response belongs to which file, malformed responses and call counts, not live-model quality. Production reviews files individually.
