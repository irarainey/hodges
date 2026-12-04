# Set up Hodges

You need a model to explain the changes and permission to read the repository that holds them. They are separate: for example, you can use GitHub Copilot to review a PR in Azure DevOps.

## Open the app

On the [Windows app or browser](install.md) welcome screen, choose **Set up Hodges**. First connect your account, then choose a review model and connect a repository. If you've just signed out, you're already at **Account connection**.

## Choose who explains the code

Pick a provider your team allows to receive repository content. [What a review shares](first-review.md#what-a-review-shares) explains what that includes. Choose **one** of these routes in **Setup → Account connection**:

- **Use GitHub Copilot** if you want to use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing). Choose **Sign in with GitHub**, then **Sign in**. Open the verification page Hodges shows you, enter the one-time code **on GitHub** and approve the connection. You don't need an API key or your own GitHub App.
- **Use a model provider** to connect to a cloud service or [use a local model](#use-a-local-model). Enter the base URL and a model or deployment ID. For public OpenAI, Anthropic or Azure services, enter your API key. For Azure, choose **Azure** for a native resource URL or **OpenAI or compatible** if the address ends in `/openai/v1/`. Choose **Connect provider**.

In the browser app, the server connects to the model. The standard OpenAI and Anthropic addresses are allowed by default. For Azure, Ollama or another custom endpoint, ask the person running Hodges to [allow the exact base URL](../local-data.md#model-provider-endpoints). `localhost` means the server, or its container if it runs in Docker. A provider on another host needs a reachable HTTPS address.

Once Hodges has saved the connection, setup takes you to **Review model**. Saving provider settings doesn't check that the model can reply. To check before sharing any code, choose **Account connection → Test connection** for a [test with a sample diff](preferences.md#account).

## Use a local model

Hodges can send reviews and follow-up questions to a local OpenAI-compatible endpoint instead of a cloud model. You don't need a Copilot subscription for this. You still need read access to fetch PRs from GitHub or Azure DevOps.

For example, if [Ollama](https://docs.ollama.com/api/openai-compatibility#local-server-usage) is running on the same machine as the Hodges desktop app:

1. Run `ollama ls` and note the full name of a downloaded chat model that supports tool calls. The Hodges connection test uses a tool to read its sample diff.
2. In **Setup → Account connection**, choose **Use a model provider**, then **OpenAI or compatible**. Set **Base URL** to `http://127.0.0.1:11434/v1` and **Default model or deployment ID** to the name from `ollama ls`.
3. Leave **API key** blank for a standard local Ollama installation and choose **Connect provider**. On the next screen, keep the primary model field blank to use the model you just entered.

**Next: [Choose review models](models.md)** · [Guide contents](../../USERGUIDE.md)
