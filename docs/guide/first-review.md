# Understand your first PR

Suppose a PR says “Keep the draft if a save fails.” The editor, storage code and tests have all changed. Rather than reading the files alphabetically, start with a question: **if the save times out, what stops the editor from clearing my draft?** Here's how to follow that question through Hodges.

## Before you open the PR

Choose a repository in the workspace. Its queue lists open PRs in the order GitHub or Azure DevOps returns them, not in risk order. Each card shows the target branch, commits ahead (**↑**) and behind (**↓**), and the last completed rating. A dash means “unknown”, not zero.

Automatic reviews are on by default. **To read the diff without sending code to a model, turn off Preferences → General → Automatically review PRs and files before opening the PR.** You can then browse **Files** and choose **Review PR** only when you want an explanation.

### What a review shares

A review sends your model provider the PR title, description, file paths and changes, including documents. A file review can also include unchanged lines and excerpts from related files, such as a test that might disprove a concern. The overview can include text from reviewed files. A commit review includes the commit message and its changes. This is true whether you start a review or it starts automatically. If the material shouldn't go to your provider, keep automatic reviews off and don't send it through a manual review, line explanation or chat.

## Start with the promise

Open the PR and read **Overview**. This explains the change across files: in our example, look for how a failed save reaches the editor, not just a list of files that mention drafts. File explanations can appear first because Hodges uses them to write the overview.

The **Description** badge compares the PR's title and description with the changes. **Clear**, **Good**, **Misleading** and **Incorrect** describe the wording, not the safety of the code. A PR can accurately describe a risky change. **No description provided** means there was no description to assess.

Check **coverage** beneath the summary. If a diff was unavailable or only part of a large change was reviewed, the overview can't answer questions about the missing part.

## Follow one behaviour into the diff

1. In **Files**, expand the editor file. Read its explanation, then choose **Diff** to see the additions and deletions. You can read them side by side or in one column. Switching views doesn't call the model.
2. Find the line that clears the draft. Does it run after every save attempt, or only after a successful one? Select the lines and choose **Explain these lines** if you need help with the condition.
3. Check what happens on a timeout. A test that saves successfully doesn't tell you whether the draft survives a failure. Look for or run a test for that case. If the caller isn't in the diff, read it in the repository.

You may finish with an explanation you can give someone else, or with a precise question the diff doesn't answer. Either is more useful than treating a rating as approval.

[Ask a follow-up question](questions.md) · [Understand a risk rating](risk.md) · [Guide contents](../../USERGUIDE.md)
