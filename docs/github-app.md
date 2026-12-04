# Register a GitHub App for Hodges

Use these steps if you're publishing Hodges with your own GitHub App registration. If you're setting up an existing Hodges installation, use the [repository access guide](guide/repository-access.md#github) instead. Connecting a model provider directly doesn't require a GitHub App.

**Keep the registration read-only.** Hodges reads repository data to explain pull requests. Even the comment shortcut only opens GitHub in the user's browser; it needs no write permission.

1. In GitHub, go to **Settings → Developer settings → GitHub Apps**. Register an app (or edit the existing registration) and enable **Device Flow**.
2. Under **Permissions & events → Repository permissions**, set **Pull requests** to **Read-only**. On private repositories, add **Contents: Read-only** for branch comparisons, commit reviews, whole-file context and reconstructing patches GitHub omits or truncates. Without Contents access, Hodges can review a complete patch supplied by GitHub; if it cannot recover the complete change, it leaves that file unrated. Save without requesting write permissions. Owners of existing installations may need to accept the permission change.
3. Before building the Windows app or Docker image, set `githubClientId` and `githubAppSlug` in [`app.config.json`](../app.config.json). Use the public **Client ID**, not the numeric App ID. The slug is the part after `/apps/` on the registration's **Public page**. Do not include a client secret in configuration or build artifacts.

To use another registration when running locally, set both `GITHUB_CLIENT_ID` and `GITHUB_APP_SLUG` in the server or desktop process environment. The installation link must point to the same app used for sign-in.

Registration enables sign-in; it doesn't grant repository access. The repository owner chooses where to install the app, and the signed-in user must also have read access. See [troubleshooting repository access](guide/repository-access.md#if-github-says-the-repository-is-not-found) for the user steps.
