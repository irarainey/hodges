# Set up Hodges

Your model and repository don't have to be on the same service. For example, GitHub Copilot can explain changes on a pushed GitLab branch or an open merge request when you connect the project with a [GitLab token](repository-access.md#gitlab).

## Open the app

When you open Hodges, the status bar shows **Checking account connection…**. If the check fails, the main pane shows the error. Choose **Retry account check** to try again.

On your first visit, choose **Set up Hodges** on the welcome screen. Connect your model account, choose a review model, then connect a repository. If your account and a repository are already connected, Hodges opens the workspace instead. If you've just signed out, you're already at **Account connection**.

<a name="choose-who-explains-the-code"></a>

## Connect your model account

GitHub Copilot is the recommended way to get started. Reviews and follow-up questions use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing). You don't need an API key or your own GitHub App. Check [what code a review shares](first-review.md#what-a-review-shares) before connecting.

1. In **Setup → Account connection**, choose **Sign in with GitHub**, then **Sign in**.
2. Open the verification page Hodges shows you, enter the one-time code **on GitHub** and approve the connection.
3. Back in Hodges, keep **Copilot default** in the **Models** step unless you want a specific model. Choose **Continue to repositories**.

Saving a connection doesn't test the model. To try it with a sample diff instead of your code, return to **Account connection** and choose [**Test connection**](preferences.md#account).

<a name="use-a-local-model"></a>

### If you use another model provider

Choose **Use a model provider** instead of signing in with GitHub. Enter the provider's **Base URL** and **Default model or deployment ID**. For Azure, select **Azure** for a native resource URL or **OpenAI or compatible** for an `/openai/v1/` endpoint. Enter your API key for OpenAI, Anthropic or Azure, then choose **Connect provider**.

An OpenAI-compatible local endpoint such as Ollama also works with a model that supports tool calls. Leave **API key** blank if the endpoint doesn't need one. Reviews can be slow depending on the model and your hardware.

In the browser app, the server connects to the provider. The standard OpenAI and Anthropic addresses are allowed by default. For Azure or another custom endpoint, ask the person running Hodges to [allow the exact base URL](../local-data.md#model-provider-endpoints).

**Next: [Choose review models](models.md)** · [Guide contents](../../USERGUIDE.md)
