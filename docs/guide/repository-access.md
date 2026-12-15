# Connect a repository

In **Setup → Repositories**, paste the repository's HTTPS address, not a branch, PR or MR link. Use the read permissions below for open requests and pushed branches. Hodges supports [GitHub.com](#github), [GitLab.com](#gitlab) and [Azure DevOps Services](#azure-devops-services), not self-hosted instances.

If you've already connected a repository with a token under the same GitHub owner, GitLab top-level group or Azure DevOps organisation, the token field shows dots and names the repository the saved token comes from. Choose **Connect repository** to check that token for the new repository only, or type a different token instead. A token restricted to one repository may not work for another.

## GitHub

Use an address like `https://github.com/OWNER/REPOSITORY`. If you signed in with GitHub, choose **Install or configure the GitHub App**. Signing in tells Hodges who you are; installing the app tells GitHub which repositories Hodges may read. Choose the account or organisation that owns the repository and select the repository. If the app is already installed, add the repository to that installation. An organisation owner may need to approve it. Back in Hodges, choose **Connect repository**.

If you connected a model provider directly, use a **fine-grained personal access token (PAT)** for GitHub. You can also use one instead of your Copilot sign-in for repository access. Restrict it to this repository:

1. In GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Give it a name and short expiry. Set **Resource owner** to the account that owns the repository.
2. Choose **Only select repositories** and select your repository. Grant **Pull requests: Read-only** for PRs and the diffs GitHub supplies. For private repositories, add **Contents: Read-only** to look up which commit changed a file, review individual commits, compare branches, read whole files for context or fill in missing diffs. Without it, Hodges can still review a complete PR diff supplied by GitHub. GitHub includes **Metadata: Read-only** automatically. No write permission is needed.
3. Generate the token. If your organisation requires approval, wait for it before connecting a private repository. In Hodges choose **Use a separate repository token** if shown, paste it in the GitHub token field and choose **Connect repository**.

### If GitHub says the repository is not found

A 404 can mean GitHub is hiding a private repository. First open the URL on GitHub with the same account. If it opens there, check the credential you used in Hodges:

- **GitHub sign-in:** Check that the app installation includes the repository and that any required approval has come through. If your organisation uses single sign-on, [start a sign-on session before authorising the app again](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app-on-behalf-of-a-user).
- **Fine-grained token:** Check the token's expiry, resource owner, selected repositories and approval status. Installing the app won't change what a token can read.

Retry **Connect repository**. You don't need write access or a different model account.

## GitLab

Use the project's address, for example `https://gitlab.com/group/subgroup/project`. Include all subgroups; a `.git` suffix is fine.

1. In the project's **Settings → Access tokens**, create a [project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/) with the **Reporter** role, the `read_api` scope and a short expiry. `read_repository` alone doesn't cover merge requests. You don't need `api` or a write scope.
2. In Hodges, paste it in **GitLab access token** and choose **Connect repository**. If the check fails, verify the project path, role, scope and expiry.

A project token limits access to one project, but it belongs to a bot. **My approval** checks the bot's vote, and new-comment alerts follow MRs authored by that account. If you need these features for your own MRs and votes, or can't create a project token, use a personal access token with `read_api` in the same field. Its permissions can extend beyond this project.

## Azure DevOps Services

Use an address like `https://dev.azure.com/ORGANISATION/PROJECT/_git/REPOSITORY` or the HTTPS clone URL. You'll need an **Azure DevOps PAT** even if you use Copilot for reviews. Your account needs [Read on the repository](https://learn.microsoft.com/en-us/azure/devops/repos/git/set-git-repository-permissions?view=azure-devops), not Contributor access.

1. In Azure DevOps, open **User settings → Personal access tokens → New Token**. Give it a name and short expiry. Select the organisation that holds the repository.
2. Under **Scopes**, choose **Custom defined → Code → Read** (`vso.code`), then **Create**. This token is scoped to an organisation, not a single repository; your account's permissions still apply. Leave **Full access** and write permissions off.
3. Copy the token into Hodges' **Azure DevOps personal access token** field and choose **Connect repository**. If it fails, check the organisation, expiry and scope. If your organisation blocks PATs, ask an administrator about the policy rather than adding permissions.

## If a repository read fails

The HTTP number in a provider error is from GitHub, GitLab or Azure DevOps. It does not mean your model account has failed.

- **401 — credential rejected.** Reconnect GitHub if you used its sign-in. If you used a repository token, check its expiry or revocation and replace it in Setup if needed.
- **403 — access denied.** Check the repository selection, read permissions and organisation approval for the credential you used (see the provider instructions above). Do not grant write access.
- **Rate limit — 429, or a GitHub 403 identified as throttling.** Wait for the retry time. The pull list can be incomplete until the next refresh; replacing the token is not the remedy.
- **5xx — provider error.** Retry the read later and check the provider's service status if it persists. Keep your existing connection.

<a name="once-connected"></a>

## Open the workspace

Once a repository shows **Connected**, choose **Open workspace** to [add a pushed branch or open a request](pull-list.md). You don't need an open PR to use the workspace.

From the workspace, choose **View → Manage repositories** or the **+** beside the repository picker to return to this screen.

To change the order in the workspace picker, drag a repository by its name in **Saved repositories**, or use its **Move up** and **Move down** buttons. Hodges saves the order for the next time you open the workspace. Only connected repositories appear in the picker.

### Open a saved repository

Signing out clears tokens, not addresses. After signing back in, choose **Continue to repositories** in the **Models** step. Your previous addresses are under **Saved repositories**.

1. If you're signed in with GitHub and the repository is on GitHub, choose **Connect with GitHub** to check access with that sign-in. Otherwise, or if you prefer a separate token, choose **Enter token**. Hodges fills in the URL; paste the repository token and choose **Connect repository**.
2. **Connect with GitHub** also checks other disconnected repositories saved under the same GitHub user or organisation. A repository the GitHub App can't read stays disconnected. Existing connections, including those using separate tokens, are left alone.
3. Choose **Open workspace**. Repositories whose access checks failed stay in Setup so you can retry.

## Replace a repository token

Choose **Manage repositories** (the **+** beside the repository picker), then **Update** beside the repository. Enter the new token. **Copy any reviews or chats you want to keep before choosing Update beneath the token field.** If the new token passes the access check, Hodges replaces the old connection and clears that repository's saved work. A failed check leaves the old connection in place. Choose **Cancel** to discard the draft token and return to the empty repository form without changing access.

Hodges lists only disconnected or token-connected repositories under the same GitHub owner, GitLab top-level group or Azure DevOps organisation. Choose **Only this repository**, or **Check and update all** to try the new token for the listed repositories. Hodges checks the repository you chose first. If it succeeds, Hodges checks the others individually. Each successful update clears that repository's saved reviews and chats; a failed check leaves its access and saved work unchanged. Check the results before revoking the old token at [GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens), [GitLab](https://docs.gitlab.com/user/project/settings/project_access_tokens/) or [Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops).

Enter repository tokens only in the repository token field, not in a URL or the model API-key field. Keep tokens out of logs, issues and chat. **If a token leaks, revoke it at the provider immediately.** Removing a repository from Hodges doesn't revoke the token.

**Next: [Understand your first change](first-review.md)** · [Guide contents](../../USERGUIDE.md)
