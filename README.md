<p align="center">
  <img src="images/logo-200.png" alt="Hodges logo">
</p>

# Hodges

**Hodges helps engineers understand pull requests, especially large changes written with coding agents.** A PR description might explain why a change is needed. Finding out what happens to a caller or a user often means following the code across several files.

Hodges reads GitHub and Azure DevOps pull requests and GitLab.com merge requests. It explains how the code worked before, how it works now and how the edits fit together. You can follow an explanation into the diff or ask about a part of the code that's new to you.

For reviews and follow-up questions, use GitHub Copilot, connect to OpenAI, Anthropic or Azure, or [run a local model with Ollama](docs/guide/setup.md#use-a-local-model). Your model choice is independent of where the pull request is hosted.

**Hodges is read-only.** It can't change your code, post comments, approve or merge a change. If you want to raise something with the author, it can open the diff on GitHub, GitLab.com or Azure DevOps. You write the comment there.

## Features

- **Understand the change.** Start with the PR overview, then follow a change into a file and read the diff side by side or in one column. Hodges also checks whether the title and description match the code.
- **Ask a follow-up question.** Ask about a PR, a file, a commit or just a few selected lines. For example, what happens to a draft if a save fails? You can [reopen a saved conversation](docs/guide/questions.md#return-to-a-conversation) without asking the model again.
- **See what needs a closer look.** The PR overview counts files by risk and diff notes by issue type. Follow a note to the affected lines to see what could go wrong. You can also review any listed commit on its own. An explanation doesn't have to find a problem.
- **Catch up after a push.** See when a review is out of date. With automatic re-review enabled, Hodges updates the open PR's overview and reuses file reviews that still match the changes and settings.
- **Find the PR you need.** Sort by **Last updated** to catch up on recent activity, or by time open to find the PR that's waited longest. You can also [filter the list](docs/guide/pull-list.md) by author, risk or your own approval.
- **Choose how Hodges explains things.** Pick the review model, set the review length and add instructions about language or focus.
- **Get another perspective.** With **Rubberduck**, up to three models review the same change independently. A lead model brings their assessments together for you to consider.

## Getting started

Use the Windows app or open the Hodges address your team provides. The [installation guide](docs/guide/install.md) covers Windows and Docker. Published Windows downloads are on [GitHub Releases](https://github.com/irarainey/hodges/releases).

The **[user guide](USERGUIDE.md)** walks you through connecting your model and repository. For a worked example, [follow your first PR from its description into the diff](docs/guide/first-review.md). See the [changelog](CHANGELOG.md) for release notes.

To [connect GitLab.com](docs/guide/repository-access.md#gitlabcom), paste the project's HTTPS address, including any subgroups, and use a token with `read_api` access to that project. Hodges doesn't reuse your model sign-in for GitLab or connect to self-managed GitLab hosts.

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

The GitHub and Azure DevOps repository icons are from Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The GitLab mark identifies GitLab projects.
