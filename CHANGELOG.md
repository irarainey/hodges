# Changelog

## 1.1.0 (unreleased)

### Added

- The list of open PRs refreshes for the selected repository every ten minutes by default. Change the interval or turn it off in **Preferences → General**.
- The main PR pane shows existing comments and your repository account's approval. The **My approval** filter can hide PRs you've already approved without hiding PRs whose approval status is unknown.
- Filter the PR queue by author, PR number, draft state or title using removable tags.
- PR queue cards now show which PRs are unreviewed or partially reviewed. Both the queue and the open PR show drafts and confirmed merge conflicts with the target branch.
- Copy individual questions and answers from a review chat, including code blocks, without selecting text.

### Changed

- **Ask Hodges** now welcomes general software engineering questions and comparisons with other tools, even when they aren't part of the selected change.
- Open PR cards show the risk rating, **Comments**, **Draft** and **Merge conflicts** on one compact line beneath the branches.
- **Ask Hodges** now allows two minutes per reply attempt. Chat and reviews retry temporary model failures up to three times per assessment; an unfinished chat reply is replaced, not saved twice.
- **Ask Hodges** and **Review again** now use compact outlined buttons on PR, file and commit reviews. **Conversations** has a matching outline on the main tab bar.
- The PR queue now starts at a quarter of the workspace width, giving the review more room. Saved divider positions are unchanged.
- Each PR queue card now shows both the source and target branches, with an arrow indicating the merge direction, just like the main PR pane.
- Refreshing the PR queue shows just the counts of new, updated and closed PRs in a blue notice that dismisses after 3.5 seconds.
- Reorganised the [user guide](USERGUIDE.md) into chapters covering installation, model selection, repository access and the review workflow. It now explains review order, Rubberduck second opinions and how concurrency affects reviews.

### Fixed

- The Windows installer and Start tiles now use artwork sized for the display. The installed and portable apps use transparent Hodges icons on the taskbar.
- The PR overview now shows the verdict for an edited title or description even when the commit hasn't changed. A note distinguishes missing checks from failures and timeouts. Temporary model failures are retried without restarting the whole review.
- **Ask Hodges** stays visible in the review toolbar and can reopen a saved conversation from an earlier review. Outdated conversations remain read-only.
- A PR's review button shows progress only for its own PR review, not for a separate file or commit review. Switching repositories in the dropdown no longer cancels in-flight reviews.

## 1.0.0

Initial release of Hodges, a read-only tool for reviewing GitHub and Azure DevOps pull requests.

### Added

- Explore changes at the pull request, commit, or file level and check review findings against the diff.
- Use GitHub Copilot or your own model provider to summarise changes and answer follow-up questions.
- Run Hodges as a Windows desktop app or in a browser using Docker.
