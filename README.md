<p align="center">
  <img src="images/logo-200.png" alt="Hodges logo">
</p>

# Hodges

**Hodges helps engineers understand pull requests (PRs), especially large changes written with coding agents.** A large PR can be written faster than it can be understood. The description may explain why a change is needed, but seeing what it means for a caller or a user often takes reading across several files.

Hodges reads PRs from GitHub or Azure DevOps and explains how the code worked before, how it works now and how the edits fit together. You can follow an explanation into the diff or ask about a part of the code that's new to you.

For reviews and follow-up questions, use your existing **GitHub Copilot account** or [connect an OpenAI, Anthropic or Azure endpoint](docs/guide/setup.md#choose-who-explains-the-code) with your own API key. Either option works with repositories on GitHub or Azure DevOps.

**Hodges is read-only.** It can't change your code, post comments, approve or merge a PR. If you want to raise something with the author, it can open the relevant lines on GitHub or Azure DevOps. You write the comment there.

## Features

- **Understand the change.** Start with the PR overview, then follow a change into a file and read the diff side by side or in one column. Hodges also checks whether the title and description match the code.
- **Ask a follow-up question.** Start with a PR, file, commit or a few lines. Ask how the change works, compare another tool, or explore a broader software engineering question. Conversations are saved so you can pick up where you left off.
- **See what needs a closer look.** Risk ratings cover each reviewable file, the PR as a whole and its latest commit. For risky or dangerous changes, notes on the affected lines explain what could go wrong and when. Gaps in coverage are marked.
- **Catch up after a push.** Hodges reviews new or changed files, reuses earlier reviews when the evidence and settings still match, and updates the overview.
- **Filter open PRs.** Combine filters for author, PR number, draft status and title, or hide PRs your repository account has already approved. The list marks unreviewed PRs, partial reviews, drafts and merge conflicts. Open a PR to see whether it has comments.
- **Choose how Hodges explains things.** Pick the review model, set the review length and add instructions about language or focus.
- **Get another perspective.** With **Rubberduck**, up to three models review the same change independently. A lead model brings their assessments together for you to consider.

## Getting started

Use the Windows app or open the Hodges address your team provides. The [installation guide](docs/guide/install.md) explains the options, including running Hodges in a browser with Docker. Windows downloads are on the [latest release](https://github.com/irarainey/hodges/releases/latest); see the [changelog](CHANGELOG.md) for release notes.

The **[user guide](USERGUIDE.md)** walks you through connecting your model and repository. For a worked example, [follow your first PR from its description into the diff](docs/guide/first-review.md).

## Why the name?

During the Second World War, Britain's Air Raid Precautions (ARP) wardens each looked after a patch of streets. On a blackout patrol, a warden who spotted light escaping around a curtain could point out the exact window and explain why it mattered. The name is an affectionate nod to Warden Hodges in _Dad's Army_; this project has no connection to the programme or its rights holders.

In a review, your patch is the change in front of you. A hundred renamed imports might need a sentence of explanation and no warning. One line that lets a failed save erase someone's draft deserves a closer look. Hodges shows you that line and explains the consequence. If it finds nothing worth flagging, it says so.

## Human-First Engineering

Hodges follows [Human-First Engineering](https://humanfirstengineering.dev/): use AI to get better at reading and reasoning about changes, not to hand that work over. Start with what you expect the PR to do. Use Hodges to follow an unfamiliar path or question an assumption, then check its explanation against the diff. If the change could lose data or expose it to the wrong person, trace that path yourself and verify it with a test. Neither an OK rating nor agreement between models settles the question.

The person responsible for the change still needs to explain why it works. The [framework](https://humanfirstengineering.dev/framework) explains the principles.

## For developers

The **[developer guide](DEVELOPERGUIDE.md)** covers running Hodges from source, hosting it with Docker, testing changes and packaging a release.

## Licence

Hodges is open source under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). Copyright © 2026 Hodges contributors.

You can use, modify and share Hodges, including commercially. You can also charge for hosting it. If you modify Hodges and let people use your version over a network, you must prominently offer those users the corresponding source code for that version, free of charge, under the AGPL. If you distribute a build, you must also make its corresponding source available as the licence requires.

Using Hodges to review a repository doesn't change that repository's licence. Third-party components and assets keep their own licences.

## Credits

The repository icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
