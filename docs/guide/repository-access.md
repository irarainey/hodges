# Connect a repository

In **Setup → Repositories**, paste the repository's HTTPS URL. Follow the steps for [GitHub](#github), [GitLab.com](#gitlabcom) or [Azure DevOps](#azure-devops-services). Hodges needs read access to the changes, never permission to write.

## GitHub

Use an address like `https://github.com/OWNER/REPOSITORY`. If you signed in with GitHub, choose **Install or configure the GitHub App**. Signing in tells Hodges who you are; installing the app tells GitHub which repositories Hodges may read. Choose the account or organisation that owns the repository and select the repository. If the app is already installed, add the repository to that installation. An organisation owner may need to approve it. Back in Hodges, choose **Connect repository**.

If you connected a model provider directly (including a local model), use a **fine-grained personal access token (PAT)** for GitHub. You can also use one instead of your Copilot sign-in for repository access. Restrict it to this repository:

1. In GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Give it a name and short expiry. Set **Resource owner** to the account that owns the repository.
2. Choose **Only select repositories** and select your repository. Grant **Pull requests: Read-only** for PRs and the diffs GitHub supplies. For private repositories, add **Contents: Read-only** if you want to review individual commits, compare branches, read whole files for context or fill in missing diffs. Without it, Hodges can still review a complete PR diff supplied by GitHub. GitHub includes **Metadata: Read-only** automatically. No write permission is needed.
3. Generate the token. If your organisation requires approval, wait for it before connecting a private repository. In Hodges choose **Use a separate repository token** if shown, paste it in the GitHub token field and choose **Connect repository**.

### If GitHub says the repository is not found

A 404 can mean GitHub is hiding a private repository. First open the URL on GitHub with the same account. If it opens there, check the credential you used in Hodges:

- **GitHub sign-in:** Check that the app installation includes the repository and that any required approval has come through. If your organisation uses single sign-on, [start a sign-on session before authorising the app again](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app-on-behalf-of-a-user).
- **Fine-grained token:** Check the token's expiry, resource owner, selected repositories and approval status. Installing the app won't change what a token can read.

Retry **Connect repository**. You don't need write access or a different model account.

## GitLab.com

Use the **project's HTTPS address**, for example `https://gitlab.com/group/subgroup/project`. Include all subgroups; a `.git` suffix is fine. Don't paste a group page, MR link or SSH address. Hodges supports GitLab.com, not self-managed GitLab hosts.

1. In the project's **Settings → Access tokens**, create a [project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/) with the **Reporter** role, the `read_api` scope and a short expiry. `read_repository` alone doesn't cover merge requests. You don't need `api` or a write scope.
2. In Hodges, paste it in **GitLab project access token (read_api)** and choose **Connect repository**. If the check fails, verify the project path, role, scope and expiry.

A project token limits access to one project, but it belongs to a bot. **My approval** checks the bot's vote, and new-comment alerts follow MRs authored by that account. If you need these features for your own MRs and votes, or can't create a project token, use a personal access token with `read_api` in the same field. Its permissions can extend beyond this project.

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

Enter repository tokens only in the repository token field, not in a URL or the model API-key field. Keep tokens out of logs, issues and chat. **If a token leaks, revoke it at the provider immediately.** Removing a repository from Hodges doesn't revoke the token.

**Next: [Understand your first PR](first-review.md)** · [Guide contents](../../USERGUIDE.md)
