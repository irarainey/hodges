# Hodges user guide

This guide follows the current source. If a control isn't in your installed version, check the [release notes](CHANGELOG.md). Published downloads are on [GitHub Releases](https://github.com/irarainey/hodges/releases). **Help → Documentation** opens the guide without closing your workspace.

Use Hodges while you're developing a change or when someone asks you to review one. If a coding agent has changed several files on your branch, push the branch to your connected repository and inspect the changes **before opening a pull request**. Hodges can't see uncommitted edits or local-only commits. If a request is already open, select it to see the author's description and discussion alongside the code.

In this guide, **PR** means pull request on GitHub or Azure DevOps; on GitLab the same controls say **MR** (merge request). Branch reviews work on all three. Hodges explains changes; it doesn't edit code, post comments or approve anything.

## Table of contents

<!-- Keep the original guide's section bookmarks with their corresponding chapters. -->

### Get started

1. [Install and open Hodges](docs/guide/install.md). Choose the Windows app or use Hodges in your browser.
2. <a name="connect-to-github-copilot"></a>[Connect GitHub Copilot](docs/guide/setup.md) to use your Copilot allowance for reviews and questions. If your team uses OpenAI, Anthropic or Azure, you can [connect that provider directly](docs/guide/setup.md#if-you-use-another-model-provider).
3. <a name="choose-a-review-model"></a>[Choose review models](docs/guide/models.md). Start with one model, or add a second opinion with Rubberduck.
4. <a name="connect-a-repository"></a><a name="github-reuse-your-sign-in-or-use-a-fine-grained-pat"></a><a name="azure-devops-services-use-an-organisation-scoped-pat"></a><a name="if-github-sign-in-works-but-repository-access-fails"></a><a name="look-after-your-token"></a>[Connect a repository](docs/guide/repository-access.md). Give Hodges read-only access to the changes you want to understand.

### Use the workspace

- [Choose which sidebar lists to show](docs/guide/pull-list.md#choose-which-lists-to-show) and give branches or open requests more room.
- [Review a pushed branch](docs/guide/pull-list.md#understand-a-branch-before-opening-a-pr-or-mr) against its target, or [find an open PR](docs/guide/pull-list.md#find-a-pull-request) by author, title or risk.
- <a name="open-a-pull-request"></a><a name="read-the-results"></a><a name="overview-understand-the-change"></a>[Understand your first change](docs/guide/first-review.md). Use [**Sources**](docs/guide/review-order.md#trace-a-change-to-its-files) to follow one behaviour across the diff, from the code that changes it to the tests that check it.
- [See how a review runs](docs/guide/review-order.md). Read file results as they finish and see how Hodges builds the overview.
- <a name="files-follow-a-finding-to-the-diff"></a><a name="interpret-a-rating"></a><a name="where-the-score-comes-from"></a>[Read risk ratings and line notes](docs/guide/risk.md). Use **Files by risk rating** and **Hodges review notes** to decide which changes to inspect.
- <a name="ask-follow-up-questions"></a><a name="comment-on-selected-lines"></a>[Ask about a change](docs/guide/questions.md). Discuss a review, select lines for an explanation or return to an earlier question.
- <a name="commits-check-the-latest-update"></a><a name="revisit-or-rerun-a-review"></a>[Catch up after a push](docs/guide/updates.md). See what the latest commit changed and which file reviews you can reuse.
- <a name="preferences-and-workspace"></a>[Make reviews work for you](docs/guide/preferences.md). Choose when reviews run, set the branch comparison target and add guidance for all reviews or one repository.
- <a name="manage-access-and-saved-data"></a>[Manage your saved work](docs/guide/saved-work.md). Learn what stays saved, when to reconnect and what signing out clears.
- [Read a diagnostic log](docs/diagnostics.md). Trace a failed action or find out why a review took longer than expected.
