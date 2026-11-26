<p align="center">
  <img src="images/logo-200.png" alt="Hodges, the code review warden">
</p>

# Hodges

Hodges is your code review warden, always on duty to help you understand a change before you wave it through.

**Know your patch.** The aim is to take a pull request (PR) from GitHub or Azure DevOps and explain, in plain English, what changed, what it touches and how risky it looks. When you have something worth saying, Hodges helps you say it. The decision stays with you.

## Why this exists

Code now arrives faster than anyone can comfortably read it. When agents are doing the typing, it's tempting to glance at the diff, spot the green tick and hit approve. That's how a small tweak to an auth rule, a quietly deleted test or a slightly-too-generous permission strolls straight past you.

There's a quieter failure too. An agent writes the code, another agent reviews it, a third replies to the review, and nobody with a pulse has read any of it. Agents talking to agents isn't engineering. It's correspondence.

Hodges starts from a simple idea: more machine-written code shouldn't mean less human judgement. It should mean _better-informed_ human judgement. That's the principle behind [Human-First Engineering](https://humanfirstengineering.dev/): use the tools to learn and understand, not to avoid learning and understanding. The understanding is yours, and so is the decision.

## The warden idea

During the wartime blackout, an air raid warden had a patch of streets to look after. Their job wasn't to run the neighbourhood. It was to know it: spot anything that looked wrong, judge how serious it was, and say so, loudly if needed. That's the idea for Hodges, with fewer whistles and a better explanation of why it's cross.

| On the patch          | In Hodges                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------- |
| **The patch**         | Your PR queues across GitHub and Azure DevOps                                            |
| **Doing your rounds** | Working through the PRs waiting on you, in an order that reflects their risk             |
| **A light showing**   | A specific hazard: an auth tweak, a schema migration, a leaked secret or a vanished test |
| **The report**        | What changed, what it reaches and why it matters                                         |
| **Having a word**     | A review comment drafted with Hodges and sent by you                                     |
| **The warden's call** | Yours. Hodges flags, explains and drafts; you decide                                     |

## How it works

Setup, the per-repository PR queue, file diffs and configurable PR and file summaries are available today. The full review workflow is planned as follows:

1. **Connect.** Sign in with GitHub or bring your own model API key. Linking your GitHub or Azure DevOps PR sources is a separate step, with read-only access by default.
2. **Walk the patch.** See the PRs waiting for you and which ones most need your attention.
3. **Spot the lights.** Look at individual changes: a refactor, new behaviour, a config edit, a dependency update or a test. A one-line permission change can deserve more attention than a hundred-line rename.
4. **Read the report.** Every rating needs reasons: what changed, what depends on it, and what to check. If Hodges can't explain a rating, it shouldn't give one.
5. **Have a word, if it's worth it.** Read the draft against the diff, edit it and choose **Send**. Saying nothing is an option.
6. **Make the call.** Approve or request changes in your own tools. Hodges never approves, merges or votes.

Under the bonnet, Hodges uses the [GitHub Copilot SDK](https://github.com/github/copilot-sdk) and its CLI runtime. Each review gets one read-only tool: `get_file_diff` for one file's displayed changes or `get_pr_evidence` for PR intent, changed code and file assessments. The separate connection test uses only `get_pr_diff`, a fixed demonstration diff. None can run shell commands or post a review.

To edit what Hodges asks the model, start with the [PR prompt](packages/core/src/prompts/pull-request.md) or [file prompt](packages/core/src/prompts/file-review.md). Both plug into the [shared review instructions](packages/core/src/prompts/review.md), which define the ratings and response format. Keep `{{scope}}` where the task-specific guidance belongs and `{{tool}}` where the evidence tool is named. The [prompts directory](packages/core/src/prompts/) also contains the connection test and short request messages. Restart the hosted server or rebuild the desktop app to pick up edits.

## Review comments

The aim is better comments, not more of them.

**Considered.** A draft belongs on a specific line of a specific PR. It should say what the reviewer needs to check and why. Alongside the editable text, the reviewer sees the rationale, confidence and whether the point is **blocking** or something to **consider**.

**Rational.** Ground the comment in the code and its context. “This removes the expiry check; what rejects an expired session now?” gives the author something to check. “This looks risky” doesn't.

**Measured for the risk.** A risky change warrants a few well-argued comments on the things that matter. A low-risk change gets none by default. Code can nearly always be improved; the question is whether it's worth interrupting someone about.

**Yours.** A comment should go out under your name only after you've read it, edited it and explicitly sent it. The first Send is the point to request comment permission. That grant isn't consent to send another comment. Hodges won't reply to existing comments, answer bots or start a thread on its own. The [review decision](docs/adr/0006-human-sent-comments.md) records this boundary.

**Good for learning.** The draft starts from the explanation, so you can check its reasoning against the change rather than paste an opinion you didn't form.

## What Hodges won't do

- **Approve, merge or vote on a PR.** Not now, not later, not if you ask nicely.
- **Post anything on its own.** Every comment must be read, edited and sent by a person.
- **Talk to other agents.** No bot replies or agent-to-agent threads.
- **Bury you in nitpicks.** A pile of minor remarks buries the one that counts.
- **Hide its working.** A rating with no explanation is just a louder green tick.
- **Replace your judgement.** The warden reports. You decide what to do about it.

## Where it runs

The same Vue UI runs as a hosted web app, in a [Docker container](#hosted-deployment), or on Windows in [Electron](#windows-store-package). Web and container use HTTP and server-sent events; Electron uses IPC. Windows builds include a signed APPX for local installation, a portable ZIP and an unsigned APPX for Store submission.

## Getting started

Install Bun 1.4.5 and Node 24 LTS. From the repository root:

```sh
bun install --frozen-lockfile
bun run dev          # web: http://localhost:5173 ; API: 127.0.0.1:3000
bun run desktop      # build the same UI and open Electron
```

Use one of the two run commands. To stop both the web and API dev servers, press **Ctrl+C** in the terminal running `bun run dev`.

**VS Code:** Open the repository root and install dependencies as above. In **Run and Debug**, select **Hodges: Desktop** or **Hodges: Website**, then press **F5**. Desktop builds the app and launches Electron with the main-process debugger. Website starts both dev servers and opens the Vue app in an Edge debugging session once Vite is ready. Stop the website's terminal launch with **Shift+F5** to stop its servers as well as the browser session.

On first launch, choose **Setup** beneath the Hodges logo. Connect your account or API key, choose a **Review model** (or keep the default), then enter an HTTPS repository URL and verify read access. Add another repository or select **Open Workspace**. Subsequent launches open the workspace directly: choose a repository on the left, then select a PR to see its description, commits and changed files alongside its author, branches and provider link.

The repository picker shows the GitHub or Azure DevOps icon beside each repository. Use the trash button beside the picker, or beside an entry in **Setup → Saved repositories**, to remove its address and saved access from Hodges. This does not delete the remote repository. Removing the last repository returns you to Setup. Select **Account connection** to sign out or switch accounts, or **Review model** to change the model without disconnecting. The provider icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Opening a PR reviews its changed text files first. **Hodges says…** then compares the description and commits with the diffs and file assessments, looking for cross-file effects and differences between intent and implementation. Large changes are assessed in groups before the final synthesis. The report shows how many listed files were reviewed and flags partial diffs, unavailable text and incomplete file lists. **Low risk** means the evidence points to a contained change; **Risky** highlights a consequential change worth checking; **Not rated** means there is insufficient evidence.

Automatic reviews run even while you stay on **Overview**. File ratings appear in **Files** as they arrive. To run reviews manually, turn off **Automatically review PRs and files**. Expanding a file then reads its diff without calling the model; selecting **Review PR** runs any missing file reviews before the combined review.

Reopening a PR restores reviews for its current revision, model and review length. A new commit requires a fresh PR assessment, but a file does not need another model call if the host verifies that its review evidence still matches. Large PRs can also reuse intermediate group assessments when their full input still matches. On a PR, **Regenerate Review** always reruns the final synthesis. On a file, **Regenerate Review** invalidates the combined review for that length and model; automatic mode updates it, while manual mode waits for you. These bounded caches stay in host memory and are cleared when you sign out or the host session ends.

The PR queue shows the rating for the current model and review length. **Not reviewed** means there is no current assessment; **Not rated** means Hodges reviewed the PR but had too little evidence to rate it. Starting a review from either pane uses the same host scheduler and PR snapshot. The host sends file ratings as they become ready and rechecks the PR before publishing the final assessment.

The queue reads the open PR list when you select a repository; it does not poll. Use the refresh button beside a PR to check just that PR, or **Refresh all pull requests** beside the repository picker to check every page. The queue flags new PRs and changed source commits since its last check and removes PRs that are no longer open. Refreshing updates the selected PR’s details if it changed, without starting a model review.

In **Preferences → General**, choose the theme, automatic reviews and **Concurrent reviews** (1–5, default 5). PR and file reviews share this limit. Lower it if you encounter memory pressure or provider throttling; lowering it lets active work finish before queued reviews start. Select **Save** to apply and remember changes, or **Cancel** to discard them. Signing out under **Account connection** closes Preferences and returns you to the Hodges logo and **Setup** button. Saved preferences and repository URLs are kept; repository access must be reconnected.

**Review length** in the same tab applies to both PR and file reviews. The overall PR gets more room in **What changed** to explain how the changes fit together and whether they deliver the stated intent. **Why this rating** stays focused on the evidence and a concrete check.

| Review length    | File review   | Overall PR review |
| ---------------- | ------------- | ----------------- |
| Short            | 60–100 words  | 120–180 words     |
| Medium (default) | 120–180 words | 200–300 words     |
| Long             | 200–300 words | 320–500 words     |

These totals exclude the rating and coverage notes. If the response misses the template or word range, Hodges asks the model to revise it once rather than cutting off a finding. A second invalid response shows an error instead of being saved.

**Model** chooses the model for PR and file reviews across repositories. Clicking **Review model** in the status bar opens this tab directly. GitHub sign-in offers your account's Copilot models and **Copilot default**. With an API key, enter a model or deployment ID, or leave it blank to use the connection’s default model. Quitting the application with the dialog open still remembers a valid model choice for the next launch. Switching models restores that model's cached reviews or, if automatic reviews are on, generates missing ones. **Test connection** sends a sample request using the connection’s default model, not the review override.

The application menus appear once you open the workspace. On desktop, **File → Exit** quits the application and **Help → About Hodges** shows the installed version. In the browser, use **About Hodges** in the workspace toolbar.

Use **Overview**, **Files** and **Commits** to navigate a PR. Overview formats Markdown descriptions and preserves plain text. Drag the divider to resize the queue; its width is remembered. Narrow windows show one pane at a time and default to the unified diff. The status bar shows the review model and active account connection. The desktop app restores its window position, size and maximized or full-screen state.

| Source                | Repository address                                           | Read access                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub                | `https://github.com/owner/repository`                        | Use your signed-in GitHub account if it can read that repository's PRs, or supply a fine-grained token restricted to that repository with **Pull requests: Read-only**. |
| Azure DevOps Services | `https://dev.azure.com/organisation/project/_git/repository` | Supply an Azure DevOps personal access token with **Code: Read**. Use the repository's web URL without embedded credentials.                                            |

The browser profile remembers repository addresses and application preferences, not tokens or PR contents. Desktop stores repository grants with the model credentials using OS-backed encryption. Hosted grants expire with the session: sign in again and reconnect each saved repository in Setup. Neither host requests write access.

## Signing in and keys

- **Sign in with GitHub** to use your own Copilot access. Open the GitHub link and enter the one-time code **on GitHub**. Model sign-in does not require a pasted token. Model calls use your plan's allowance; see [GitHub's Copilot billing guide](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing).
- **Use an API key** to connect OpenAI, Anthropic or Azure. Supply the provider, default model or deployment ID, endpoint and key, then select **Connect provider**. The connection test makes a model call, so your provider may charge for it.

Credentials stay on the host, never in browser storage or application logs. Desktop uses OS-backed encryption; hosted credentials live in server memory for the session. See [hosted deployment](#hosted-deployment) for expiry and endpoint restrictions.

**GitHub sign-in setup (publisher):** Register a GitHub App and enable **Device Flow**. In `app.config.json`, set `githubClientId` to its public Client ID (not its numeric App ID) and `githubAppSlug` to the part after `/apps/` on the registration's **Public page**. Set both before building the Windows app or Docker image. For a different self-hosted registration, override both `GITHUB_CLIENT_ID` and `GITHUB_APP_SLUG` on the host. No client secret belongs in the config or either build. BYOK does not require this setup.

Do not enable repository write permissions on the Copilot sign-in registration. In the planned review flow, the separate source-control grant starts read-only. Hodges won't ask for approval, merge or vote authority.

**If Copilot sign-in works but connecting a GitHub repository fails:** authorising your account and installing the app for a repository are separate steps.

Private repositories use the same GitHub sign-in as public ones; no separate token is required when both your account and the installed app have access. GitHub can return **404** rather than reveal a private repository. Hodges checks which account signed in, whether it can see the repository, and which access the installation actually grants. For an organisation using SAML SSO, [start an active SSO session before reauthorising the app](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user).

1. **App publisher:** Go to **Settings → Developer settings → GitHub Apps → Edit → Permissions & events**. Under **Repository permissions**, set **Pull requests** to **Read-only** and save. No write permission is needed.
2. **Repository owner:** After signing in, choose **Manage repository access on GitHub** in Hodges Setup. On GitHub, choose the account or organisation that owns the repository, select the repository, and approve the installation or request owner approval. For an existing installation, update the repository selection or accept any pending permission update. Your signed-in user must also have access to the repository.
3. In Hodges, retry **Connect Repository**. If the owner cannot install the app, choose **Use a separate repository token** and enter a fine-grained token for that resource owner and repository with **Pull requests: Read-only**. This does not change your Copilot sign-in.

## Project layout

Hodges is built with TypeScript, Vue 3, Vite and Bun.

| Workspace          | Responsibility                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`    | Shared domain types, PR provider and review contracts, auth and transport contracts, and the SDK adapter. No UI or HTTP handlers. |
| `packages/server`  | Hono HTTP API, session-scoped credentials, SSE, and built UI assets.                                                              |
| `packages/web`     | Vue 3, Pinia and Vue Router. The bootstrap injects `HttpApiClient` or `IpcApiClient`; components use only the shared contract.    |
| `packages/desktop` | Electron main process hosts core; an isolated preload exposes narrow IPC methods to the shared UI.                                |

See the [architecture map](ARCHITECTURE.md) for the package boundaries and [decision index](DECISIONS.md) for the reasons behind them. The app name and public GitHub client ID are in [`app.config.json`](app.config.json); host settings are documented under [hosted deployment](#hosted-deployment) and [Windows packaging](#windows-store-package). Changing `name` changes the display name without changing `@workspace/*` imports.

## Copilot runtime

Set `HODGES_REVIEW_METRICS=1` in the host environment to log source reads, snapshot and assessment cache hits, file/group/final assessments, time to the first file report, and total review duration. SDK metrics separate runtime startup and shutdown, session creation, prompt sends, format retries, and observed agent turns and model dispatches. These events are **not** provider HTTP request counts. Durations for overlapping SDK calls are summed, not wall time. No repository names, paths, prompts, credentials, or responses are logged. Hosted reviews share a process-wide ceiling of five concurrent model jobs in addition to the per-session preference.

Run `bun run bench:batch` to compare individual file calls with small batches using the real SDK and a loopback-only simulated provider. It checks per-file attribution and malformed responses as well as call counts. This benchmark is not a live-model quality evaluation; production still assesses files individually.

The only application module importing the SDK is `packages/core/src/copilot.ts`. It uses the [published `@github/copilot-sdk` 1.0.34 API and README](https://www.npmjs.com/package/@github/copilot-sdk/v/1.0.34). This requested package is now deprecated upstream in favor of `@microsoft/copilot-sdk`; the exact version is pinned rather than silently substituting a different SDK. Keep its matching optional platform package installed: it contains the CLI runtime. No separate CLI login or download is needed.

**Bun hosts the SDK in web/container mode.** `bun run sdk:smoke` exercised the real SDK, platform CLI, mock tool dispatch and incremental assistant deltas on Windows x64 and in the Linux x64 container under Bun 1.4.5. Only the model endpoint is simulated, using loopback and a dummy key. No Node fallback was needed; Electron hosts the same adapter in its built-in Node main process. Each test uses an isolated temporary runtime directory, not a developer's working tree or saved CLI login.

## Windows Store package

Build from the repository root on Windows x64 or ARM64, matching the target architecture. Outputs go to `packages/desktop/release`. All three formats include the native Copilot runtime outside the app archive. The window and executable use artwork from `packages/web/public`; APPX tiles live in `packages/desktop/resources/appx`. The build does not install the app, trust a certificate, or publish a release.

| Command                | Output                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `bun run dist:win`     | Signed `Hodges-<version>-<arch>.appx`, portable `Hodges-<version>-<arch>.zip`, and public `Hodges-Local.cer` |
| `bun run dist:zip`     | Portable ZIP only (uses the same locally signed executable)                                                  |
| `bun run dist:store`   | Unsigned `Hodges-<version>-<arch>-store.appx` for Partner Center                                             |
| `bun run dist:release` | Both APPX variants and the ZIP from one frontend build                                                       |

**Local install.** Install the Windows 10/11 SDK Signing Tools on the build machine. The build reuses or creates a non-exportable code-signing key in `Cert:\CurrentUser\My`. Only its public certificate is exported; the build does not grant trust. To sideload on a test machine, verify the `.cer` thumbprint against the build machine's certificate. Then import it once into **Trusted People** from an elevated PowerShell. Install the matching APPX as the intended user (replace the example version and architecture as needed):

```powershell
Import-Certificate -FilePath '.\packages\desktop\release\Hodges-Local.cer' -CertStoreLocation Cert:\LocalMachine\TrustedPeople
Add-AppxPackage -Path '.\packages\desktop\release\Hodges-0.1.0-x64.appx'
```

**Portable.** Extract the entire ZIP and run `Hodges.exe`; no package installation or certificate import is needed. Windows may warn about an unfamiliar publisher. Desktop credentials and settings still use the user's profile, not the extracted folder.

**Microsoft Store.** Set `APPX_IDENTITY_NAME`, `APPX_PUBLISHER` (the full publisher distinguished name), and `APPX_PUBLISHER_DISPLAY_NAME` to the exact Hodges values from **Partner Center → Product identity** before running `dist:store` or `dist:release`. Upload only the `-store.appx`. It uses the assigned identity and is left unsigned for Microsoft; it is not the sideload package.

## Hosted deployment

```sh
docker build -t hodges .
docker run --rm -p 127.0.0.1:3000:3000 hodges
```

Open `http://localhost:3000`. Without Docker, run `bun run --cwd packages/web build` and `bun start`. Hosted mode serves the UI and `/api` on the same origin. Set `PORT` and `HOST` to change the bind address. For remote use, terminate HTTPS at a trusted reverse proxy and set `PUBLIC_ORIGIN` to the exact external origin (e.g. `https://changes.example.com`, no trailing slash); do not buffer `/api/connection`.

The browser gets an opaque, HttpOnly, SameSite cookie, marked Secure for HTTPS. Hosted credentials stay in session-scoped server memory and expire after one hour; restart or sign-out clears them. **TODO:** use encrypted, expiring storage before supporting durable or multi-replica sessions. No secret goes in browser storage. Do not configure a proxy to log request bodies, cookies, or authorization headers.

Hosted BYOK permits `https://api.openai.com/v1` and `https://api.anthropic.com` by default. Operators can add trusted exact endpoints with `BYOK_BASE_URLS` (comma-separated), for example an Azure endpoint. Do not allow arbitrary user-chosen server-side destinations. Desktop credentials use Electron `safeStorage`, not the renderer; sign-out removes the saved credentials.

## Development checks

```sh
bun run typecheck
bun run lint
bun run test
bun run sdk:smoke
bun run build
```

`GET /api/auth` returns only the mode. `PUT /api/auth` replaces credentials; `DELETE /api/auth` signs out. `POST /api/connection` emits SSE `text` events and ends with `done` or `error`. None of these routes targets a PR. HTTP and IPC use the same analysis interface.

## A note on the name

Hodges is a codename. The idea of a stern but fair-minded person walking their patch and telling you what they see comes from the wartime air raid warden. It's an affectionate nod, and this project has no connection to any television programme or its rights holders.

## References

- [Human-First Engineering](https://humanfirstengineering.dev/)
- [GitHub Copilot SDK](https://github.com/github/copilot-sdk)
