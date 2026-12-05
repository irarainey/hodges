# Hodges user guide

**Latest release covered by this guide: [Hodges 1.5.0](CHANGELOG.md#150).** Find published downloads on [GitHub Releases](https://github.com/irarainey/hodges/releases). In Hodges, choose **Help → Documentation** to open this guide without closing your workspace.

Hodges helps you understand a pull request (PR) on GitHub or Azure DevOps, or a merge request (MR) on GitLab.com: what the code did before, how it works now and what that means for someone using it. It doesn't change code, write comments or approve changes. When this guide says **PR**, the same review steps apply to an MR unless noted. [Connect a GitLab.com project](docs/guide/repository-access.md#gitlabcom) to get started.

## Table of contents

<!-- Keep the original guide's section bookmarks with their corresponding chapters. -->

### Get started

1. [Install and open Hodges](docs/guide/install.md). Choose the Windows app or use Hodges in your browser.
2. <a name="connect-to-github-copilot"></a>[Set up your account connection](docs/guide/setup.md). Use GitHub Copilot, a cloud provider or a [local model](docs/guide/setup.md#use-a-local-model).
3. <a name="choose-a-review-model"></a>[Choose review models](docs/guide/models.md). Start with one model, or add a second opinion with Rubberduck.
4. <a name="connect-a-repository"></a><a name="github-reuse-your-sign-in-or-use-a-fine-grained-pat"></a><a name="azure-devops-services-use-an-organisation-scoped-pat"></a><a name="if-github-sign-in-works-but-repository-access-fails"></a><a name="look-after-your-token"></a>[Connect a repository](docs/guide/repository-access.md). Give Hodges read-only access to the PRs you want to understand.

### Use the workspace

- [Find a pull request](docs/guide/pull-list.md). Filter or sort the list, read the badges and jump to new comments on your own PR.
- <a name="open-a-pull-request"></a><a name="read-the-results"></a><a name="overview-understand-the-change"></a>[Understand your first PR](docs/guide/first-review.md). Follow a promised change from the description through the overview to the lines that implement it.
- [See how a review runs](docs/guide/review-order.md). Read individual file results while the PR review runs and see when the overview is ready.
- <a name="files-follow-a-finding-to-the-diff"></a><a name="interpret-a-rating"></a><a name="where-the-score-comes-from"></a>[Read risk ratings and line notes](docs/guide/risk.md). Use **File risk count** and **Diff notes issues** to decide which changes to inspect.
- <a name="ask-follow-up-questions"></a><a name="comment-on-selected-lines"></a>[Ask about a change](docs/guide/questions.md). Discuss a review, select lines for an explanation or return to an earlier question.
- <a name="commits-check-the-latest-update"></a><a name="revisit-or-rerun-a-review"></a>[Catch up after a push](docs/guide/updates.md). See what the latest commit changed and which file reviews you can reuse.
- <a name="preferences-and-workspace"></a>[Make reviews work for you](docs/guide/preferences.md). Choose when reviews run, how much to read, what to focus on and how the workspace looks.
- <a name="manage-access-and-saved-data"></a>[Manage your saved work](docs/guide/saved-work.md). Learn what stays saved, when to reconnect and what signing out clears.
- [Read a diagnostic log](docs/diagnostics.md). Trace a failed action or find out why a review took longer than expected.
