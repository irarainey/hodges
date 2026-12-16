# Hodges developer guide

To work on Hodges, [run it locally](#run-locally). To host the browser version without a development checkout, [use the published Docker image](#run-with-docker). To understand changes on a pushed branch or an open pull or merge request, start with the [user guide](USERGUIDE.md).

## Where instructions belong

Before editing the app, read the [contributor instructions](AGENTS.md). To change what Hodges asks a model, see [Review prompts](#review-prompts).

## Run locally

Install the Bun version pinned in [`package.json`](package.json) and Node 24 LTS. From the repository root, run `bun install --frozen-lockfile`, then choose how to launch the app:

| Command           | What it starts                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `bun run dev`     | Web UI at `http://localhost:5173` and API at `127.0.0.1:3000`. Press **Ctrl+C** to stop both. |
| `bun run desktop` | Builds the same UI and opens it in Electrobun on Windows.                                     |

In VS Code, open the repository root and install dependencies as above. In **Run and Debug**, choose **Desktop** or **Website** and press **F5**. Desktop builds and launches the Electrobun host with the Bun debugger. Website starts both dev servers and opens Edge when Vite is ready. Stop the website's terminal launch with **Shift+F5** to stop its servers and browser session.

The model connection and read-only repository access are separate. See [Set up your account connection](docs/guide/setup.md) and [Connect a repository](docs/guide/repository-access.md). [GitHub App registration](docs/github-app.md) is only needed if your build uses a different GitHub App.

### Windows desktop

Desktop development requires Windows x64 and the Microsoft Edge WebView2 Runtime. Install the Bun VS Code extension if you want to use F5. The first build prepares the pinned Electrobun toolchain. The [desktop host](packages/desktop/src/app/main.ts), installed app and portable ZIP share the `%LOCALAPPDATA%\HodgesElectrobun` profile. Close any running copy before launching from source, or Hodges will activate the existing window instead. For testing without your account or saved reviews, use the packaged smoke check below.

The packaged smoke check uses the [portable ZIP](docs/windows-packaging.md#build-the-windows-packages) from `bun run dist:win`, not the installer. With the ZIP in `dist`, run this command from the repository root in an interactive Windows session:

```powershell
$version = (Get-Content -Raw .\package.json | ConvertFrom-Json).version
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\packages\desktop\test\packaged\smoke.ps1 -Zip ".\dist\Hodges-$version-x64.zip"
```

The check extracts a disposable copy, checks the executable names and icons, and starts `hodges.exe` from the ZIP's top level. It checks that a second launch restores the minimised window, then exercises sign-in, repository access, review completion, cancellation, failure and restart using local fixtures. It doesn't install the app or measure live provider latency. To compare live builds, use the [review timings in the diagnostic log](docs/diagnostics.md#a-review-is-slow).

## Check a change

For a routine change, run the tests that cover it and `bun lint` from the repository root. You don't need to rebuild the Windows installer. For the full set of checks, `bun run check` runs lint, type-checking, tests, the [SDK smoke test](#copilot-runtime) and the build, stopping at the first failure.

The [CI workflow](.github/workflows/ci.yml) runs `bun run test` on both Windows and Linux. To reproduce a failure, use the same OS and pass the failed test file to that command. A Vitest timeout is a test-runner limit, not a [model request deadline](docs/guide/review-order.md#how-long-will-hodges-wait).

For file-review performance changes, the [file throughput tests](packages/core/test/review/files/file-throughput.test.ts) count provider reads and simultaneous model calls against a simulated GitHub PR. The [Azure preview test](packages/server/test/review/azure-preview-handoff.test.ts) checks that opening and reviewing a diff avoids duplicate downloads without bypassing a revoked permission. Neither measures live model latency.

For GitLab changes, the [diff tests](packages/core/test/pulls/gitlab-diffs.test.ts) cover incomplete listings and missing patches. For comment changes, the [provider tests](packages/core/test/pulls/inline-comments.test.ts) distinguish general discussion from file comments on all three services. The [hosted GitLab test](packages/server/test/review/gitlab.test.ts) checks that neither kind of comment, nor its author, reaches the model during reviews or chat. These tests use simulated responses, not live accounts.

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

Open [http://localhost:3000](http://localhost:3000). The port mapping limits access to your machine. Run `docker stop hodges` to stop and remove the container. Both routes reuse the `hodges-data` volume, so the next container can restore settings and unexpired sessions. See [hosting and storage](docs/local-data.md) for private volume permissions, HTTPS and model endpoints, or [diagnostics](docs/diagnostics.md) to troubleshoot an action.

## Package a release

Windows packages and Docker images use the `version` in the root [`package.json`](package.json). For a Windows release, [configure signing](docs/windows-packaging.md#sign-a-windows-release) and run `bun run dist:win`. Attach the ZIP and Setup EXE from the top-level `dist` directory. Without the signing card, use `bun run check:win` for the same packaging check as CI.

Publishing a GitHub release or running **Build and Publish Docker Image** manually pushes the Docker image with both the version tag and `latest`. A GitHub release tag must match the version; a leading `v` is also accepted and preserved as an extra image tag.

## How the app fits together

See the [architecture map](ARCHITECTURE.md) for how the web and desktop apps work, and the [decision index](DECISIONS.md) for design constraints.

Changing `name` in [`app.config.json`](app.config.json) renames the application, not just its display label. It also changes the desktop app identity and the device keys used for theme, layout and legacy settings migration. Plan how to carry those over for existing users. The `@workspace/*` imports do not change.

See the [shared contracts](packages/core/src/contracts/api.ts) for request and result types. `GET /api/auth` lists the account status and repositories connected to the session. It doesn't return tokens or test whether the provider still accepts them for repository access. A saved address is a workspace preference, not a connection. `PUT /api/auth` starts a replacement session; the previous repository connections, reviews and chats don't carry over. `DELETE /api/auth` signs out. `POST /api/connection` tests the default model with a sample diff.

### Review prompts

The [prompt builder](packages/core/src/copilot/prompts.ts) gives assessments and [review chat](packages/core/src/copilot/prompts/review-chat.md) the same read-only boundary. File, PR and commit assessments use the [pair-programmer guidance](packages/core/src/copilot/prompts/pair-programmer.md) and must return prose explanations, not code or commands. Chat shares that guidance but may show a short example in response to an engineering question. It cannot run the example or inspect the repository on demand.

The [review length setting](docs/guide/preferences.md#review-style) limits the explanation, not the scorecard. Core [calculates the word limit](packages/core/src/contracts/review-options.ts) before the model writes the final summary. For large branch, PR and MR reviews, the [group prompt](packages/core/src/copilot/prompts/overview-group.md) combines related changes. The [overview pipeline](ARCHITECTURE.md#grouping-large-reviews) checks that every completed file review contributed.

When changing overview prompts or model fixtures, include [source references](ARCHITECTURE.md#overview-sources) even for a single reviewed file. Supply one `outcomeRefs` array per nonblank model line, including headings but not the count Hodges adds. For example, `[[], [0], [], [0, 1]]` links two headings and their respective bullets to two inputs: the first bullet cites input 0 and the second cites both. Omit `outcomeRefs` when no file was reviewed. See the [parser examples](packages/core/test/review/overview/sources.test.ts) and [renderer tests](packages/web/test/review/overview/sources.test.ts).

For **Follow this change**, the [overview prompt](packages/core/src/copilot/prompts/pull-request.md) requests `sourceSteps` per section for ungrouped evidence. The [file prompt](packages/core/src/copilot/prompts/file-review.md) can supply `sourceLine` even without a finding. Neither replaces `outcomeRefs`. For [verified renames without text edits](ARCHITECTURE.md#moves-and-renames), cite the file without inventing a changed line.

Both prompts use the [shared instructions](packages/core/src/copilot/prompts/review.md) and the relevant rubric: [code](packages/core/src/copilot/prompts/risk-rubric.md), [document](packages/core/src/copilot/prompts/document-rubric.md), [configuration](packages/core/src/copilot/prompts/configuration-rubric.md) or [mixed changes](packages/core/src/copilot/prompts/mixed-rubric.md). The [scoring rule](packages/core/src/review/reports/risk.ts), not the model, applies the weights and converts area scores to a rating.

Reviews receive host-supplied evidence with the first request and have no tools. Only the [connection test](packages/core/src/copilot/prompts/connection-test.md) calls `get_pr_diff`, on a fixed sample. Restart the local server or rebuild the Docker image or desktop app after editing prompts.

### Copilot runtime

The [core adapter](packages/core/src/copilot/service.ts) uses `@microsoft/copilot-sdk`, pinned in the [core manifest](packages/core/package.json). Keep its matching optional platform package installed: it contains the runtime that Hodges starts as a separate process. No separate CLI login or download is needed. When upgrading, recheck the SDK patch: it keeps raw SDK and subprocess output out of application logs and makes failed tool or permission replies reject the waiting review.

Bun runs the SDK on both hosts, including the packaged Windows app. `bun run sdk:smoke` runs the real SDK and CLI against a simulated local provider. It tests a keyless connection, then reviews and chat with a test key. It doesn't use your account or contact a live model.

Run `bun run bench:batch` to compare individual file calls with small batches using the real SDK and a loopback provider. It checks which response belongs to which file, malformed responses and call counts, not live-model quality. Production reviews files individually.
