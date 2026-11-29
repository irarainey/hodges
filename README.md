<p align="center">
  <img src="images/logo-200.png" alt="Hodges logo">
</p>

# Hodges

**Hodges helps engineers understand pull requests (PRs), especially large changes written by coding agents.** An agent can change dozens of files before you have finished reading the first one. As more of a codebase is built this way, the bottleneck shifts from writing code to reviewing it: can you explain what will happen when this change reaches a user?

Hodges is not a PR review bot. It doesn't draft comments or post them on GitHub or Azure DevOps. Its explanations stay in your workspace, where you can follow a change across files and check it against the diff. You decide whether anything needs raising and, if it does, write the comment yourself.

> **Read-only. Hodges cannot change your repository.** It needs only read permissions to explain a PR. It cannot edit files, push commits, post comments, approve a PR or merge it.

## Getting started

**[Read the Hodges user guide](USERGUIDE.md)** to connect GitHub Copilot or your own model provider, add a repository and open your first PR. If you're already in the workspace, jump to [reading the results](USERGUIDE.md#read-the-results) or [commenting on selected lines](USERGUIDE.md#comment-on-selected-lines).

To run the website or desktop app from source, see [Run locally](#run-locally).

## Human-First Engineering

Hodges follows [Human-First Engineering](https://humanfirstengineering.dev/): use AI to get better at reading and reasoning about changes, not to hand that work over. Start with what you expect the PR to do. Use Hodges to follow an unfamiliar path or question an assumption, then check its explanation against the diff. If the change could lose data or expose it to the wrong person, trace that path yourself and verify it with a test. Neither an OK rating nor agreement between models settles the question.

The person responsible for the change still needs to explain why it works. The [framework](https://humanfirstengineering.dev/framework) explains the principles; the [user guide](USERGUIDE.md#read-the-results) shows what they look like when reviewing a PR.

## Why the name?

During the Second World War, Britain's Air Raid Precautions (ARP) wardens each looked after a patch of streets. On a blackout patrol, a warden who spotted light escaping around a curtain could point out the exact window and explain why it mattered. The name is an affectionate nod to Warden Hodges in _Dad's Army_; this project has no connection to the programme or its rights holders.

In a review, your patch is the change in front of you. A hundred renamed imports might need a sentence of explanation and no warning. One line that lets a failed save erase someone's draft deserves a closer look. Hodges shows you that line and explains the consequence. If it finds nothing worth flagging, it says so.

## Run locally

Install Bun 1.4.5 and Node 24 LTS. From the repository root, run `bun install --frozen-lockfile`, then choose one command:

| Command           | What it starts                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `bun run dev`     | Web UI at `http://localhost:5173` and API at `127.0.0.1:3000`. Press **Ctrl+C** to stop both. |
| `bun run desktop` | Builds the same UI and opens it in Electron.                                                  |

In VS Code, open the repository root and install dependencies as above. In **Run and Debug**, choose **Desktop** or **Website** and press **F5**. Desktop launches Electron with the main-process debugger. Website starts both dev servers and opens Edge when Vite is ready. Stop the website's terminal launch with **Shift+F5** to stop its servers and browser session.

### Deployment and packaging

- [Hosted deployment](docs/hosted-deployment.md): run with or without Docker, configure HTTPS and streaming, and allow provider endpoints.
- [Windows packaging](docs/windows-packaging.md): build a signed local APPX, portable ZIP or unsigned Microsoft Store submission.
- [GitHub App registration](docs/github-app.md): configure GitHub sign-in for a build or self-hosted instance.

## Development

See the [architecture map](ARCHITECTURE.md) for how the web and desktop apps work, and the [decision index](DECISIONS.md) for design constraints.

Changing `name` in [`app.config.json`](app.config.json) renames the application, not just its display label. It also changes the desktop app identity and the device keys used for theme, layout and legacy settings migration. Plan how to carry those over for existing users. The `@workspace/*` imports do not change.

See the [shared contracts](packages/core/src/contracts.ts) for the request and result types. `GET /api/auth` returns connection status and display details, never tokens or API keys. `PUT /api/auth` replaces credentials; `DELETE /api/auth` signs out. `POST /api/connection` tests the model connection rather than reviewing a PR.

```sh
bun run typecheck
bun run lint
bun run test
bun run sdk:smoke
bun run build
```

### Review prompts

The [pair-programmer guidance](packages/core/src/prompts/pair-programmer.md) applies to file reviews, PR and commit overviews, and [review chat](packages/core/src/prompts/review-chat.md).

Start with the [PR prompt](packages/core/src/prompts/pull-request.md) or [file prompt](packages/core/src/prompts/file-review.md). Both use the [shared instructions](packages/core/src/prompts/review.md) and the relevant rubric: [code](packages/core/src/prompts/risk-rubric.md), [document](packages/core/src/prompts/document-rubric.md), [configuration](packages/core/src/prompts/configuration-rubric.md) or [mixed changes](packages/core/src/prompts/mixed-rubric.md). The [scoring rule](packages/core/src/risk.ts), not the model, applies the weights and converts area scores to a rating. Reviews receive host-supplied evidence with the first request and have no tools. Only the [connection test](packages/core/src/prompts/connection-test.md) calls `get_pr_diff`, on a fixed sample. Restart the hosted server or rebuild the desktop app after editing prompts.

### Copilot runtime

The [core adapter](packages/core/src/copilot.ts) imports the pinned [`@github/copilot-sdk` 1.0.34](https://www.npmjs.com/package/@github/copilot-sdk/v/1.0.34). Upstream deprecated it in favour of `@microsoft/copilot-sdk`; don't silently substitute the successor. Keep the matching optional platform package installed: it contains the CLI runtime. No separate CLI login or download is needed.

Bun hosts the SDK on the web server and in Docker; Electron uses its built-in Node main process. `bun run sdk:smoke` exercises the real SDK, platform CLI, tool calls and streamed text in an isolated temporary directory with a loopback provider and dummy key. It has run on Windows x64 and in the Linux x64 container under Bun 1.4.5.

Set `HODGES_REVIEW_METRICS=1` on the host to log source reads, cache hits, file and final assessments, time to the first file report and total review time. SDK metrics distinguish startup and shutdown, session creation, prompt sends, format retries, agent turns and model dispatches. They do not count provider HTTP requests. Times for overlapping SDK calls are summed. Metrics omit repository names, paths, prompts, credentials and responses.

Run `bun run bench:batch` to compare individual file calls with small batches using the real SDK and a loopback provider. It checks which response belongs to which file, malformed responses and call counts, not live-model quality. Production reviews files individually.

## Credits

The repository icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
