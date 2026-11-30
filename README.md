<p align="center">
  <img src="images/logo-200.png" alt="Hodges logo">
</p>

# Hodges

**Hodges helps engineers understand pull requests (PRs), especially large changes written by coding agents.** An agent can change dozens of files before you have finished reading the first one. As more of a codebase is built this way, the bottleneck shifts from writing code to reviewing it: can you explain what will happen when this change reaches a user?

Hodges is not a PR review bot. It doesn't draft comments or post them on GitHub or Azure DevOps. Its explanations stay in your workspace, where you can follow a change across files and check it against the diff. You decide whether anything needs raising and, if it does, write the comment yourself.

> **Read-only. Hodges cannot change your repository.** It needs only read permissions to explain a PR. It cannot edit files, push commits, post comments, approve a PR or merge it.

## Features

- **Understand how the code is changing.** Hodges explains what the code did before, how it works now and why the difference matters. The PR overview connects edits across files so you can follow a change from the code that introduces it to the person who sees its effect.
- **Ask about a specific change.** Choose **Ask Hodges** on a PR, file or commit review, or select lines and choose **Explain these lines**. You can [copy a question or answer](docs/guide/questions.md#copy-a-message) or reopen a conversation to ask a follow-up. Older discussions are marked when they no longer match the diff.
- **Inspect the diff yourself.** Read additions and deletions side by side or in a unified diff, even with automatic reviews turned off. Large diffs can be partial. For Risky or Dangerous findings, a note on the affected lines explains what could break and when.
- **See where the risk lies.** Get a risk breakdown for each reviewable file, the whole PR and the latest commit. Code, configuration and documentation have different scorecards. Hodges flags gaps in coverage rather than treating an unreviewed change as safe.
- **See which PRs still need a review.** The queue distinguishes unreviewed PRs from partially reviewed ones. Both the queue and the open PR also show drafts and merge conflicts confirmed by the repository provider.
- **Check the PR's claims.** Hodges compares the title and description with the changes and flags wording that could give a reader the wrong impression. This is separate from the code's risk rating.
- **Pick up where you left off after a push.** Hodges reuses file reviews when the evidence and settings still match, reviews new or changed files, and updates the PR overview. The latest commit has its own review so you can focus on what the push added.
- **Set the length and focus.** Choose short, medium or long summaries. Add instructions for reviews and chat, such as “Explain this in French” or “Focus on what changes for callers of the old API.”
- **Choose your models.** Pick from the GitHub Copilot models available to you, or use your own OpenAI, Anthropic or Azure model. For a second opinion, turn on **Rubberduck**: up to three models review the same changes independently, then a lead model brings their assessments together.
- **Connect to GitHub or Azure DevOps with read-only access.** If you decide to comment, Hodges can open the relevant file on the provider's website, with the selected lines highlighted where possible. You write and post the comment there.

## Why the name?

During the Second World War, Britain's Air Raid Precautions (ARP) wardens each looked after a patch of streets. On a blackout patrol, a warden who spotted light escaping around a curtain could point out the exact window and explain why it mattered. The name is an affectionate nod to Warden Hodges in _Dad's Army_; this project has no connection to the programme or its rights holders.

In a review, your patch is the change in front of you. A hundred renamed imports might need a sentence of explanation and no warning. One line that lets a failed save erase someone's draft deserves a closer look. Hodges shows you that line and explains the consequence. If it finds nothing worth flagging, it says so.

## Human-First Engineering

Hodges follows [Human-First Engineering](https://humanfirstengineering.dev/): use AI to get better at reading and reasoning about changes, not to hand that work over. Start with what you expect the PR to do. Use Hodges to follow an unfamiliar path or question an assumption, then check its explanation against the diff. If the change could lose data or expose it to the wrong person, trace that path yourself and verify it with a test. Neither an OK rating nor agreement between models settles the question.

The person responsible for the change still needs to explain why it works. The [framework](https://humanfirstengineering.dev/framework) explains the principles; the [first PR walkthrough](docs/guide/first-review.md) shows how to follow a claim back to the code.

## Getting started

**[Read the Hodges user guide](USERGUIDE.md)** to follow a change across files and check its explanation against the diff. If you're new to Hodges, start with [installing and opening the app](docs/guide/install.md). Already in the workspace? [Ask about a specific change](docs/guide/questions.md).

Download the [latest Hodges release](https://github.com/irarainey/hodges/releases/latest) or see the [changelog](CHANGELOG.md) for release notes. On Windows x64, choose the [APPX installer](docs/windows-packaging.md#install-the-appx-from-a-release) or the [portable ZIP](docs/windows-packaging.md#use-the-portable-zip). The APPX needs the release's public certificate; the ZIP doesn't. You can also [run Hodges with Docker](#run-with-docker) or [build it from source](#run-locally).

## Run with Docker

Use Docker with Linux containers. Choose **one** of these options:

**Run the [public Docker image](https://github.com/irarainey/hodges/pkgs/container/hodges).** These commands pull and run the latest published build from GitHub Container Registry (GHCR). No checkout, Bun installation, GitHub login or PAT is needed to pull the image:

```sh
docker pull ghcr.io/irarainey/hodges:latest
docker run -d --rm --name hodges -p 127.0.0.1:3000:3000 -v hodges-data:/var/lib/hodges ghcr.io/irarainey/hodges:latest
```

To pin a build, replace `latest` with its release tag in both commands. Both Windows packages and Docker images use the `version` in the root [`package.json`](package.json). Publishing a GitHub release or running **Build and Publish Docker Image** manually pushes both the version tag and `latest`. A GitHub release tag must match the version; a leading `v` is also accepted and preserved as an extra image tag.

**Build from source.** To run the code in your checkout, use these commands from the directory containing the `Dockerfile`:

```sh
docker build -t hodges:local .
docker run -d --rm --name hodges -p 127.0.0.1:3000:3000 -v hodges-data:/var/lib/hodges hodges:local
```

Open **[http://localhost:3000](http://localhost:3000)**. `docker logs -f hodges` shows startup and activity; look for `Hodges is listening on port 3000.` The port mapping limits access to your machine. Run `docker stop hodges` to stop and remove the container. Both commands reuse the `hodges-data` volume, so recreating the container doesn't discard settings or end an unexpired session. [Local data and logs](docs/local-data.md) explains what the volume contains and how to configure model endpoints.

## Repository permissions

Your model connection (GitHub Copilot or a provider API key) is separate from permission to read a repository. The account granting access must already be able to read it.

| Repository            | What Hodges needs                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                | Reuse GitHub sign-in if the Hodges GitHub App is installed for the repository, or use a **fine-grained personal access token (PAT)** restricted to the repository. Grant **Pull requests: Read-only** for PRs and diffs. For private repositories, add **Contents: Read-only** for head-commit reviews, whole-file context and full branch comparisons. GitHub includes **Metadata: Read-only** automatically. |
| Azure DevOps Services | Use an **Azure DevOps PAT** for the organisation containing the project. Select only **Code: Read** (`vso.code`); your account also needs **Read** on the repository. A GitHub token or an Azure model API key won't work here.                                                                                                                                                                                |

No write, admin or PR approval permission is needed. See [Connect a repository](docs/guide/repository-access.md) for how to create, enter and replace a PAT.

## Run locally

Install Bun 1.4.5 and Node 24 LTS. From the repository root, run `bun install --frozen-lockfile`, then choose one command:

| Command           | What it starts                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `bun run dev`     | Web UI at `http://localhost:5173` and API at `127.0.0.1:3000`. Press **Ctrl+C** to stop both. |
| `bun run desktop` | Builds the same UI and opens it in Electron.                                                  |

In VS Code, open the repository root and install dependencies as above. In **Run and Debug**, choose **Desktop** or **Website** and press **F5**. Desktop launches Electron with the main-process debugger. Website starts both dev servers and opens Edge when Vite is ready. Stop the website's terminal launch with **Shift+F5** to stop its servers and browser session.

### Packaging and GitHub sign-in

- [Windows packaging](docs/windows-packaging.md): build a signed local APPX or portable ZIP.
- [GitHub App registration](docs/github-app.md): configure your own build to use a different GitHub App. This isn't required to sign in.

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

The [review length setting](docs/guide/preferences.md#choose-the-length-and-focus) controls how much room file, commit and PR summaries get. Larger commits and PRs get more room automatically; scorecards and line notes have separate limits.

Start with the [PR prompt](packages/core/src/prompts/pull-request.md) or [file prompt](packages/core/src/prompts/file-review.md). Both use the [shared instructions](packages/core/src/prompts/review.md) and the relevant rubric: [code](packages/core/src/prompts/risk-rubric.md), [document](packages/core/src/prompts/document-rubric.md), [configuration](packages/core/src/prompts/configuration-rubric.md) or [mixed changes](packages/core/src/prompts/mixed-rubric.md). The [scoring rule](packages/core/src/risk.ts), not the model, applies the weights and converts area scores to a rating. Reviews receive host-supplied evidence with the first request and have no tools. Only the [connection test](packages/core/src/prompts/connection-test.md) calls `get_pr_diff`, on a fixed sample. Restart the local server or rebuild the Docker image or desktop app after editing prompts.

### Copilot runtime

The [core adapter](packages/core/src/copilot.ts) imports the pinned [`@github/copilot-sdk` 1.0.34](https://www.npmjs.com/package/@github/copilot-sdk/v/1.0.34). Upstream deprecated it in favour of `@microsoft/copilot-sdk`; don't silently substitute the successor. Keep the matching optional platform package installed: it contains the CLI runtime. No separate CLI login or download is needed.

Bun hosts the SDK on the web server and in Docker; Electron uses its built-in Node main process. `bun run sdk:smoke` exercises the real SDK, platform CLI, tool calls and streamed text in an isolated temporary directory with a loopback provider and dummy key. It has run on Windows x64 and in the Linux x64 container under Bun 1.4.5.

Set `HODGES_REVIEW_METRICS=1` on the host to log source reads, cache hits, file and final assessments, time to the first file report and total review time. SDK metrics distinguish startup and shutdown, session creation, prompt sends, format retries, agent turns and model dispatches. They do not count provider HTTP requests. Times for overlapping SDK calls are summed. Metrics omit repository names, paths, prompts, credentials and responses.

Run `bun run bench:batch` to compare individual file calls with small batches using the real SDK and a loopback provider. It checks which response belongs to which file, malformed responses and call counts, not live-model quality. Production reviews files individually.

## Licence

Hodges is open source under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). Copyright © 2026 Hodges contributors.

You can use, modify and share Hodges, including commercially. You can also charge for hosting it. If you modify Hodges and let people use your version over a network, you must prominently offer those users the corresponding source code for that version, free of charge, under the AGPL. If you distribute a build, you must also make its corresponding source available as the licence requires.

Using Hodges to review a repository doesn't change that repository's licence. Third-party components and assets keep their own licences.

## Credits

The repository icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
