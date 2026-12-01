# Connect a repository

Hodges only needs to read your PRs. In **Setup → Repositories**, paste the repository's HTTPS URL, then follow the route for the site that hosts it. First check you can open the repository on that site yourself: connecting Hodges can't give you access you don't already have.

## GitHub

Use an address like `https://github.com/OWNER/REPOSITORY`. If you signed in with GitHub, choose **Install or configure the GitHub App**. Signing in tells Hodges who you are; installing the app tells GitHub which repositories Hodges may read. Choose the account or organisation that owns the repository and select the repository. If the app is already installed, add the repository to that installation. An organisation owner may need to approve it. Back in Hodges, choose **Connect repository**.

If you use a model API key or prefer separate repository access, use a **fine-grained personal access token (PAT)**. A token works like a password with limits. Restrict it to this repository:

1. In GitHub, go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Give it a name and short expiry. Set **Resource owner** to the account that owns the repository.
2. Choose **Only select repositories** and select the repository. Grant **Pull requests: Read-only** for PRs and the diffs GitHub supplies. For private repositories, add **Contents: Read-only** for whole-file context, latest-commit reviews and branch comparisons. Hodges also needs it to reconstruct a missing or incomplete diff from file contents. Without it, you can still review files for which GitHub supplies the complete PR diff. GitHub includes **Metadata: Read-only** automatically. No write permission is needed.
3. Generate the token. If your organisation requires approval, wait for it before connecting a private repository. In Hodges choose **Use a separate repository token** if shown, paste it in the GitHub token field and choose **Connect repository**. Don't put it in the URL or the model API-key field.

### If GitHub says the repository is not found

A 404 can mean a private repository isn't visible to the account or app. Open the repository on GitHub with the same account. If it opens, check the app installation includes it and any approval has come through. If your organisation uses single sign-on, [start a sign-on session before authorising the app again](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user). Then retry **Connect repository**. You don't need to grant write access or change your model sign-in.

## Azure DevOps Services

Use an address like `https://dev.azure.com/ORGANISATION/PROJECT/_git/REPOSITORY` or the HTTPS clone URL. You'll need an **Azure DevOps PAT** even if you use Copilot for reviews. Your account needs [Read on the repository](https://learn.microsoft.com/en-us/azure/devops/repos/git/set-git-repository-permissions?view=azure-devops), not Contributor access.

1. In Azure DevOps, open **User settings → Personal access tokens → New Token**. Give it a name and short expiry. Select the organisation that holds the repository.
2. Under **Scopes**, choose **Custom defined → Code → Read** (`vso.code`), then **Create**. This token is scoped to an organisation, not a single repository; your account's permissions still apply. Leave **Full access** and write permissions off.
3. Copy the token into Hodges' **Azure DevOps personal access token (Code: Read)** field and choose **Connect repository**. If it fails, check the organisation, expiry and scope. If your organisation blocks PATs, ask an administrator about the policy rather than adding permissions.

## Once connected

Choose **Open workspace**, or add another repository. Never put tokens in URLs, logs, issues or chat. To replace an expiring token, reconnect the same repository with the new token, then revoke the old one at the provider. **If a token leaks, revoke it immediately.** Removing a repository from Hodges doesn't revoke its token elsewhere. See the [GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) or [Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops) token settings guide.

**Next: [Understand your first PR](first-review.md)** · [Guide contents](../../USERGUIDE.md)
