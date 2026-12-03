# Set up Hodges

You need two connections: **a model to explain the changes** and **permission to read the repository that holds them**. They needn't come from the same company. For example, you can use GitHub Copilot to understand a PR in Azure DevOps.

## Open the app

If you haven't opened Hodges yet, [choose an installation](install.md). On the welcome screen choose **Set up Hodges**. You'll go through **Account connection**, **Review model** and **Repositories**, in that order. Signing in at the first step doesn't give Hodges access to your private repositories.

## Choose who explains the code

Pick a provider your team allows to receive repository content. [What a review shares](first-review.md#what-a-review-shares) explains what that includes. Choose **one** of these routes in **Setup → Account connection**:

- **Use GitHub Copilot** if you want to use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing). Choose **Sign in with GitHub**, then **Sign in**. Open the verification page Hodges shows you, enter the one-time code **on GitHub** and approve the connection. You don't need an API key or your own GitHub App.
- **Use an API key** if you want reviews billed to your OpenAI, Anthropic or Azure account. Select the provider, check its base URL (the address it gives you for requests), and enter your default model or deployment ID and API key. Choose **Connect provider**. In the browser app, the standard OpenAI and Anthropic addresses are allowed by default. For Azure or any other custom base URL, the person running Hodges must [allow that address](../local-data.md#model-provider-endpoints) first.

When the connection succeeds, setup takes you to **Review model**. If you're unsure whether the model can reply, you can [test the connection with a sample diff](preferences.md#check-or-change-your-account).

The connection test starts with 15 seconds; loading the Copilot model list starts with 10 seconds. On temporary failures, each can retry up to three times, doubling the time allowed each time. If the connection test has already shown part of a reply, it reports the failure instead of replaying the text.

**Next: [Choose review models](models.md)** · [Guide contents](../../USERGUIDE.md)
