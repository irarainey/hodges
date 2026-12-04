# Set up Hodges

You need two connections: **a model to explain the changes** and **permission to read the repository that holds them**. They needn't come from the same company. For example, you can use GitHub Copilot to understand a PR in Azure DevOps.

## Open the app

If you haven't opened Hodges yet, [choose an installation](install.md). On the welcome screen choose **Set up Hodges**. You'll go through **Account connection**, **Review model** and **Repositories**, in that order. Signing in at the first step doesn't give Hodges access to your private repositories.

## Choose who explains the code

Pick a provider your team allows to receive repository content. [What a review shares](first-review.md#what-a-review-shares) explains what that includes. Choose **one** of these routes in **Setup → Account connection**:

- **Use GitHub Copilot** if you want to use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing). Choose **Sign in with GitHub**, then **Sign in**. Open the verification page Hodges shows you, enter the one-time code **on GitHub** and approve the connection. You don't need an API key or your own GitHub App.
- **Use a model provider** to connect to a cloud service or [use a local model](#use-a-local-model). Enter the base URL and a model or deployment ID. For public OpenAI, Anthropic or Azure services, enter your API key. For Azure, choose **Azure** for a native resource URL or **OpenAI or compatible** if the address ends in `/openai/v1/`. Choose **Connect provider**.

The browser app allows the standard OpenAI and Anthropic addresses by default. For Azure or any custom URL, the person running Hodges must [allow that exact address](../local-data.md#model-provider-endpoints) first. The server connects to the model, so `localhost` means the server (or its container), not the computer running your browser.

When the connection succeeds, setup takes you to **Review model**. If you're unsure whether the model can reply, you can [test the connection with a sample diff](preferences.md#check-or-change-your-account).

Give the connection test or model list a moment if the provider is slow. Hodges retries temporary failures. If the test has already shown part of a reply, it reports the failure instead of replaying the text.

## Use a local model

Hodges can send reviews and follow-up questions to a local OpenAI-compatible endpoint instead of a cloud model. You don't need a Copilot subscription for this. You still need read access to fetch PRs from GitHub or Azure DevOps.

For example, if [Ollama](https://docs.ollama.com/api/openai-compatibility#local-server-usage) is running on the same machine as the Hodges desktop app:

1. Run `ollama ls` and note the full name of a downloaded chat model that supports tool calls. The Hodges connection test uses a tool to read its sample diff.
2. In **Setup → Account connection**, choose **Use a model provider**, then **OpenAI or compatible**. Set **Base URL** to `http://127.0.0.1:11434/v1` and **Default model or deployment ID** to the name from `ollama ls`.
3. Leave **API key** blank for a standard local Ollama installation, then choose **Connect provider**. Under **Preferences → Account**, choose **Test connection** to try the model without sending repository code.

For the browser app, use an address reachable from the Hodges server and have the operator allow it. Plain HTTP is accepted only on loopback; a model on another machine or across a Docker network needs an HTTPS endpoint.

**Next: [Choose review models](models.md)** · [Guide contents](../../USERGUIDE.md)
