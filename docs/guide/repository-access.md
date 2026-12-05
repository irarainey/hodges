# Connect a repository

Hodges only needs to read your pull or merge requests. In **Setup → Repositories**, paste the repository's HTTPS URL, then follow the route for the site that hosts it. First check you can open the repository on that site yourself: connecting Hodges can't give you access you don't already have.

## GitHub

Use an address like `https://github.com/OWNER/REPOSITORY`. If you signed in with GitHub, choose **Install or configure the GitHub App**. Signing in tells Hodges who you are; installing the app tells GitHub which repositories Hodges may read. Choose the account or organisation that owns the repository and select the repository. If the app is already installed, add the repository to that installation. An organisation owner may need to approve it. Back in Hodges, choose **Connect repository**.

If you connected a model provider directly (including a local model), use a **fine-grained personal access token (PAT)** for GitHub. You can also use one instead of your Copilot sign-in for repository access. Restrict it to this repository:

1. In GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Give it a name and short expiry. Set **Resource owner** to the account that owns the repository.
2. Choose **Only select repositories** and select your repository. Grant **Pull requests: Read-only** for PRs and the diffs GitHub supplies. For private repositories, add **Contents: Read-only** if you want to review individual commits, compare branches, read whole files for context or fill in missing diffs. Without it, Hodges can still review a complete PR diff supplied by GitHub. GitHub includes **Metadata: Read-only** automatically. No write permission is needed.
3. Generate the token. If your organisation requires approval, wait for it before connecting a private repository. In Hodges choose **Use a separate repository token** if shown, paste it in the GitHub token field and choose **Connect repository**. Don't put it in the URL or the model API-key field.

### If GitHub says the repository is not found

A 404 can mean GitHub is hiding a private repository. First open the URL on GitHub with the same account. If it opens there, check the credential you used in Hodges:

- **GitHub sign-in:** Check that the app installation includes the repository and that any required approval has come through. If your organisation uses single sign-on, [start a sign-on session before authorising the app again](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app-on-behalf-of-a-user).
- **Fine-grained token:** Check the token's expiry, resource owner, selected repositories and approval status. Installing the app won't change what a token can read.

Retry **Connect repository**. You don't need write access or a different model account.

## GitLab.com

Paste the **project** address, not a merge request or group page. For example, use `https://gitlab.com/group/project` or `https://gitlab.com/group/subgroup/project` (include all subgroups). An HTTPS clone address ending in `.git` also works. SSH addresses and self-managed GitLab hosts are not supported.

1. In GitLab, open the project's **Settings → Access tokens** and create a [project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/) with a short expiry. Use the **Reporter** role and select **`read_api`**, not `api` or a write scope. The token must be able to read this project's code and merge requests. `read_repository` alone isn't enough to read merge request metadata.
2. In Hodges, paste the token in **GitLab project access token (read_api)** and choose **Connect repository**. If project tokens aren't available, a personal access token with `read_api` can also read projects the account can access; prefer a project token to limit its reach.
3. If access fails, check the project path, the token's expiry, role and scope. No model sign-in (including GitHub Copilot) supplies GitLab access. Don't paste the token into the project URL or the model API-key field.

A project token belongs to a GitLab bot account. Hodges still shows confirmed approvals, but **My approval** checks the bot's vote, not yours. Use a personal token if you want that filter to reflect your own GitLab account.

## Azure DevOps Services

Use an address like `https://dev.azure.com/ORGANISATION/PROJECT/_git/REPOSITORY` or the HTTPS clone URL. You'll need an **Azure DevOps PAT** even if you use Copilot for reviews. Your account needs [Read on the repository](https://learn.microsoft.com/en-us/azure/devops/repos/git/set-git-repository-permissions?view=azure-devops), not Contributor access.

1. In Azure DevOps, open **User settings → Personal access tokens → New Token**. Give it a name and short expiry. Select the organisation that holds the repository.
2. Under **Scopes**, choose **Custom defined → Code → Read** (`vso.code`), then **Create**. This token is scoped to an organisation, not a single repository; your account's permissions still apply. Leave **Full access** and write permissions off.
3. Copy the token into Hodges' **Azure DevOps personal access token (Code: Read)** field and choose **Connect repository**. If it fails, check the organisation, expiry and scope. If your organisation blocks PATs, ask an administrator about the policy rather than adding permissions.

<a name="once-connected"></a>

After you connect a repository, choose **Open workspace**, or stay on this screen to add another repository.

## Open a saved repository

Signing out clears tokens, not addresses. After signing back in, choose **Continue to repositories** on the **Review model** screen. Your previous addresses are under **Saved repositories**.

1. If you're signed in with GitHub and the repository is on GitHub, choose **Connect with GitHub** to check access with that sign-in. Otherwise, or if you prefer a separate token, choose **Enter token**. Hodges fills in the URL; paste the repository token and choose **Connect repository**.
2. Repeat for as many repositories as you need, then choose **Open workspace**. Only connected repositories appear in the workspace picker. The others stay in Setup, even if an access check failed.

## Replace a repository token

Choose **Manage repositories** (the **+** beside the repository picker), then **Update token** beside the repository. Enter the new token. **Copy any reviews or chats you want to keep before choosing Update access.** If the new token passes the access check, Hodges replaces the old connection and clears that repository's saved work. A failed check leaves the old connection in place.

If several repositories use the same token, update each one before revoking the old token at [GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens), [GitLab.com](https://docs.gitlab.com/user/project/settings/project_access_tokens/) or [Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops).

Never put tokens in URLs, logs, issues or chat. **If a token leaks, revoke it at the provider immediately.** Removing a repository from Hodges doesn't revoke the token.

**Next: [Understand your first PR](first-review.md)** · [Guide contents](../../USERGUIDE.md)
