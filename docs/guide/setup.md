# Set up Hodges

You need two connections: **a model to explain the changes** and **permission to read the repository that holds them**. They needn't come from the same company. For example, you can use GitHub Copilot to understand a PR in Azure DevOps.

## Open the app

On Windows x64, use the [APPX installer](../windows-packaging.md#install-the-appx-from-a-release) or [portable ZIP](../windows-packaging.md#use-the-portable-zip). The installer needs the release's signing certificate; the ZIP doesn't. To work in a browser, [run Hodges with Docker](../../README.md#run-with-docker) or [start it from source](../../README.md#run-locally). Open the app and choose **Set up Hodges** beneath the logo.

## Choose who explains the code

Pick a provider your team allows to receive repository content. [What a review shares](first-review.md#what-a-review-shares) explains what that includes. Choose **one** of these routes in **Setup → Account connection**:

- **Use GitHub Copilot** if you want to use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing). Choose **Sign in with GitHub**, then **Sign in**. Open the verification page Hodges shows you, enter the one-time code **on GitHub** and approve the connection. You don't need an API key or your own GitHub App.
- **Use an API key** if you want reviews billed to your OpenAI, Anthropic or Azure account. Select the provider and enter its base URL (the address it gives you for requests), default model or deployment ID, and API key. Choose **Connect provider**. For Azure in the browser app, the person running Hodges must [allow that address](../local-data.md#model-provider-endpoints) first.

In **Setup → Review model**, keep the default or choose your primary model. One is enough to start. Choose **Continue to repositories**. You can change models or [get a second opinion](preferences.md#get-a-second-opinion) later.

To check the model connection without sending any of your PR, use **Preferences → Account → Test connection**. It sends a sample change to the default model using your account.

**Next: [Connect a repository](repository-access.md)** · [Guide contents](../../USERGUIDE.md)
