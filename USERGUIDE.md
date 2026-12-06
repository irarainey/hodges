# Hodges user guide

This guide follows the current source. If a control isn't in your installed version, check the [release notes](CHANGELOG.md). Published downloads are on [GitHub Releases](https://github.com/irarainey/hodges/releases). **Help → Documentation** opens the guide without closing your workspace.

Hodges helps you understand what changed in the code and what that means for someone using it. It doesn't change code, write comments or approve changes. This guide uses **PR** for a pull request. On GitLab, look for **MR** (merge request) in the same controls. Where the steps differ, the guide says so.

## Table of contents

<!-- Keep the original guide's section bookmarks with their corresponding chapters. -->

### Get started

1. [Install and open Hodges](docs/guide/install.md). Choose the Windows app or use Hodges in your browser.
2. <a name="connect-to-github-copilot"></a>[Connect GitHub Copilot](docs/guide/setup.md) to use your Copilot allowance for reviews and questions. If your team uses OpenAI, Anthropic or Azure, you can [connect that provider directly](docs/guide/setup.md#if-you-use-another-model-provider).
3. <a name="choose-a-review-model"></a>[Choose review models](docs/guide/models.md). Start with one model, or add a second opinion with Rubberduck.
4. <a name="connect-a-repository"></a><a name="github-reuse-your-sign-in-or-use-a-fine-grained-pat"></a><a name="azure-devops-services-use-an-organisation-scoped-pat"></a><a name="if-github-sign-in-works-but-repository-access-fails"></a><a name="look-after-your-token"></a>[Connect a repository](docs/guide/repository-access.md). Give Hodges read-only access to the PRs you want to understand.

### Use the workspace

- [Find a pull request](docs/guide/pull-list.md). Filter or sort the list, read the badges and open one of your PRs when new comments arrive.
- <a name="open-a-pull-request"></a><a name="read-the-results"></a><a name="overview-understand-the-change"></a>[Understand your first PR](docs/guide/first-review.md). [Walk through a change across files](docs/guide/first-review.md#walk-through-this-change), then inspect the diff or [read comments](docs/guide/first-review.md#read-user-comments).
- [Personalise reviews with additional instructions](docs/guide/preferences.md#personalise-reviews-with-additional-instructions). Use **Review guidance** to tell Hodges what you already know or ask it to focus on security, performance or API compatibility.
- [See how a review runs](docs/guide/review-order.md). Read individual file results while the PR review runs and see when the overview is ready.
- <a name="files-follow-a-finding-to-the-diff"></a><a name="interpret-a-rating"></a><a name="where-the-score-comes-from"></a>[Read risk ratings and line notes](docs/guide/risk.md). Use **Files by risk rating** and **Hodges review notes** to decide which changes to inspect.
- <a name="ask-follow-up-questions"></a><a name="comment-on-selected-lines"></a>[Ask about a change](docs/guide/questions.md). Discuss a review, select lines for an explanation or return to an earlier question.
- <a name="commits-check-the-latest-update"></a><a name="revisit-or-rerun-a-review"></a>[Catch up after a push](docs/guide/updates.md). See what the latest commit changed and which file reviews you can reuse.
- <a name="preferences-and-workspace"></a>[Make reviews work for you](docs/guide/preferences.md). Choose when reviews run, how much to read and how the workspace looks.
- <a name="manage-access-and-saved-data"></a>[Manage your saved work](docs/guide/saved-work.md). Learn what stays saved, when to reconnect and what signing out clears.
- [Read a diagnostic log](docs/diagnostics.md). Trace a failed action or find out why a review took longer than expected.
