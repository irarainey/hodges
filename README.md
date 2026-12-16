<p align="center">
  <img src="images/logo-200.png" alt="Hodges logo">
</p>

# Hodges

**Hodges helps developers understand changes to their codebase.** A coding agent can change a dozen files while you're still working out how the first two fit together. Hodges explains what behaves differently and points you to the diff so you can check the explanation yourself.

You don't need to wait for a pull request. **[Review a pushed branch](docs/guide/pull-list.md#understand-a-branch-before-opening-a-pr-or-mr)** to check your work before sharing it with a teammate. Hodges also reads pull requests (PRs) on GitHub.com and Azure DevOps Services, and merge requests (MRs) on GitLab.com. It reads from the connected repository, not your local working copy.

[GitHub Copilot](docs/guide/setup.md) is the recommended way to review changes and ask follow-up questions, whether your repository is on GitHub, GitLab or Azure DevOps. You can also [use another model provider](docs/guide/setup.md#if-you-use-another-model-provider).

![Hodges Overview](images/hodges-overview.png)

## Features

- **Understand the whole change.** The **Overview** explains what behaves differently, even when most of the work is moving or renaming code. On a PR or MR, **Description** checks the title and description against the reviewed files.
- **Check the explanation.** Expand **Sources** and choose [**Follow this change**](docs/guide/first-review.md#follow-one-behaviour-into-the-diff) to step through the code, configuration and tests behind one behaviour.
- **Decide which lines to inspect.** Read each file's explanation alongside its diff, side by side or inline. [Risk ratings and line notes](docs/guide/risk.md) point you to changes worth a closer look and explain what could go wrong. A review doesn't have to find a problem.
- **Ask a follow-up question.** Ask about the overview or a reviewed file, or select lines in the diff and choose **Explain these lines**. You can [reopen saved reviews and conversations](docs/guide/saved-work.md) without asking the model again.
- **Read the PR discussion.** See [posted comments](docs/guide/first-review.md#read-user-comments) without sending them to the model. To reply, open the discussion on the repository website.
- **Review at your own pace.** Let Hodges update a review after a push to a followed branch or the request you're reading, or start reviews yourself. On a PR or MR, you can also [review a single commit](docs/guide/updates.md#inspect-a-commit).
- **Find what to review next.** Switch between connected repositories, sort open requests by recent activity or time open, and [filter the list](docs/guide/pull-list.md) by author, risk or your own approval.
- **Personalise your reviews.** Choose the model and review length. Add [general guidance](docs/guide/preferences.md#personalise-reviews-with-additional-instructions) for all reviews or [repository guidance](docs/guide/preferences.md#repos) for a concern specific to one codebase.
- **Get another perspective.** With [Rubberduck](docs/guide/models.md#get-a-second-opinion-with-rubberduck), up to three models review the same change independently. A lead model brings their assessments together for you to consider.
- **Hodges is read-only.** It can't post on your behalf, change code, approve or merge.

## How research shapes a review

Hodges reviews the files first, then explains related edits together. Instead of listing a new button, its code and its tests, the review can tell you: “If an upload fails, you can retry without choosing the file again.” A convincing explanation can still be wrong, so you can check it against the diff. [Research on code review and AI advice](docs/guide/review-order.md#why-explanations-take-this-shape) guided these choices; the studies didn't test Hodges.

## Getting started

Download the Windows app from [GitHub Releases](https://github.com/irarainey/hodges/releases), open your team's Hodges address or [run it with Docker](DEVELOPERGUIDE.md#run-with-docker). The **[user guide](USERGUIDE.md)** takes you from sign-in to [reviewing your first change](docs/guide/first-review.md). See the [changelog](CHANGELOG.md) for release notes.

## Why the name?

In the 1970s British sitcom _Dad's Army_, Hodges is a greengrocer who serves as an Air Raid Precautions (ARP) warden during the Second World War. A glimmer behind a curtain is enough for the whole street to hear him: “Put that light out!” His neighbours might prefer a quieter reminder, but a warden's job is to look out for everyone on the street.

In a code review, you're the warden and the codebase is your patch. Protecting it means understanding what a change does and what still needs to work as before. A coding agent can rewrite a save routine across a dozen files faster than you can follow what happens between them. You can read every diff, see nothing obviously wrong, and still not know the answer to the question that matters: if the save fails, does the person who pressed **Save** still have their draft?

Hodges helps you trace that question from the button to the error handler and the test. If the draft is safe, understanding why may be all you need. If the test covers a successful save but not a failed one, you know where to spend the next few minutes of your review. Either way, the judgement stays with you.

This project has no connection to _Dad's Army_ or its rights holders.

## Human-First Engineering

Hodges follows [Human-First Engineering](https://humanfirstengineering.dev/): use AI to get better at reading and reasoning about changes, not to hand that work over. Start with what you expect the change to do. Use Hodges to follow an unfamiliar path or question an assumption, then check its explanation against the diff. If the change could lose data or expose it to the wrong person, trace that path yourself and verify it with a test. Neither an OK rating nor agreement between models settles the question.

The person responsible for the change still needs to explain why it works. The [framework](https://humanfirstengineering.dev/framework) explains the principles.

## For developers

The **[developer guide](DEVELOPERGUIDE.md)** covers running Hodges from source, hosting it with Docker, testing changes and packaging a release.

## Licence

Hodges is open source under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). Copyright © 2026 Hodges contributors.

You can use, modify and share Hodges, including commercially. You can also charge for hosting it. If you modify Hodges and let people use your version over a network, you must prominently offer those users the corresponding source code for that version, free of charge, under the AGPL. If you distribute a build, you must also make its corresponding source available as the licence requires.

Using Hodges to review a repository doesn't change that repository's licence. Third-party components and assets keep their own licences.

## Credits

The GitHub and Azure DevOps repository icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The GitLab mark identifies GitLab projects.
