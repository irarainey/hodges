# Hodges user guide

This guide covers [Hodges 1.0.0](https://github.com/irarainey/hodges/releases/tag/1.0.0), the current release.

When a coding agent changes a dozen files, it can be hard to know where to start reading. Hodges helps you follow a change through a GitHub or Azure DevOps pull request (PR). It explains the code and points you to the diff so you can check the explanation yourself. It doesn't approve PRs or write comments for you.

On Windows x64, [install the APPX and its signing certificate](docs/windows-packaging.md#install-the-appx-from-a-release) or [extract the portable ZIP](docs/windows-packaging.md#use-the-portable-zip). To use Hodges in a browser, [run the public Docker image](README.md#run-with-docker) or [start it from source](README.md#run-locally). Open Hodges and choose **Set up Hodges** beneath the logo.

To find this guide again, choose **Help → Documentation**. It opens in your browser without closing your workspace.

[Connect to GitHub Copilot](#connect-to-github-copilot) → [Choose a review model](#choose-a-review-model) → [Connect a repository](#connect-a-repository) → [Open a pull request](#open-a-pull-request) → [Read the results](#read-the-results)

## Connect to GitHub Copilot

Setup makes two separate connections: one to the model that explains the code, and one to the repository that holds it. Start with the model.

**With GitHub Copilot:** In **Setup → Account connection**, choose **Sign in with GitHub**, then **Sign in**. Open the GitHub verification page that Hodges shows you. Enter the one-time code **on GitHub** and approve the connection. Reviews use your [Copilot allowance](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing). You don't need an API key or your own GitHub App.

**With your own provider:** Choose **Use an API key** instead. Select OpenAI, Anthropic or Azure. Enter the provider's base URL, default model or deployment ID, and API key. Select **Connect provider**. The provider may charge for calls. For Azure in the browser version, [allow your Azure base URL](docs/local-data.md#model-provider-endpoints) first.

To check that the model can reply, use **Preferences → Account → Test connection**. This sends a sample diff to the default model, so you can test the connection without sharing any of your PR. It still uses your model account.

## Choose a review model

One model is enough to get started. Pick one your team allows you to share code with: the model reads the changes to explain them.

In **Setup → Review model**, keep the default or choose a primary model. GitHub lists the Copilot models available to you. With an API key, enter your model or deployment ID. Select **Continue to repositories**. You can change your choice later under **Preferences → Models**.

**Want a second opinion?** Choose a specific primary model, then select **Add model** under **Rubberduck**. You can add up to two. Each reads the same changes independently; the primary model normally brings their explanations together. That takes longer and uses more tokens, but it can help you spot a different interpretation. Agreement isn't proof. Check the review details to see which models contributed. Follow-up questions go to the model named on the report, not to all of them.

## Connect a repository

In **Setup → Repositories**, paste the repository's HTTPS URL. Hodges recognises GitHub or Azure DevOps and shows the right sign-in options. It only needs to **read** the repository. If you use a personal access token (PAT), think of it as a password with limits: it lets Hodges act on your behalf, but only within the permissions you and the token both have.

### GitHub: reuse your sign-in or use a fine-grained PAT

Use a URL like `https://github.com/OWNER/REPOSITORY`. Signing in tells Hodges who you are; it doesn't install the Hodges GitHub App. To connect without a PAT, you need to be able to read the repository, and the app needs access to it too.

Select **Install or configure the GitHub App**. On GitHub, choose the personal account or organisation that owns the repository, then select the repository. If the app is already installed on that account, add the repository to the existing installation instead. An organisation owner may need to approve your request. Once the app has access, return to Hodges and select **Connect repository**.

Use the same read permissions whether you use the app or a fine-grained PAT:

| GitHub permission            | Why Hodges needs it                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pull requests: Read-only** | To list PRs and show which lines changed.                                                                                                         |
| **Contents: Read-only**      | On private repositories, to read the rest of a file, compare branches and review the latest commit. Without it, you can still review the PR diff. |
| **Metadata: Read-only**      | GitHub includes this automatically. You don't need Issues, Actions or any write permission.                                                       |

If you're using a model provider API key, or want repository access separate from your GitHub sign-in:

1. In GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Name the token, give it a short expiry and set **Resource owner** to the person or organisation that owns the repository.
2. Choose **Only select repositories** and select just the repository you need. Under **Repository permissions**, use the read permissions above. Generate the token. If your organisation requires approval, wait for it before connecting a private repository.
3. In Hodges, choose **Use a separate repository token** if shown. Paste the PAT into the GitHub token field and select **Connect repository**. It doesn't go in the URL or in the model API-key field.

### Azure DevOps Services: use an organisation-scoped PAT

Use `https://dev.azure.com/ORGANISATION/PROJECT/_git/REPOSITORY` or the HTTPS clone URL with `organisation@dev.azure.com`. Even if you use GitHub Copilot for the model, you'll need an **Azure DevOps PAT** to read an Azure repository.

1. Open the repository in Azure Repos first. If you can't read it there, a token won't fix that. Ask your project administrator to check your [repository Read permission](https://learn.microsoft.com/en-us/azure/devops/repos/git/set-git-repository-permissions?view=azure-devops). You don't need to be a Contributor.
2. Open **User settings → Personal access tokens → New Token**. Name the token, choose the organisation that owns the repository and set a short expiry.
3. Under **Scopes**, choose **Custom defined** and select only **Code → Read** (`vso.code`). That covers PRs, diffs, commits and files. Unlike a GitHub fine-grained PAT, this token is scoped to an organisation, not a single repository. Your account's permissions still apply. Leave **Full access**, write, pipeline and work-item permissions off.
4. Select **Create**. Copy the token into the **Azure DevOps personal access token (Code: Read)** field in Hodges and select **Connect repository**. If that fails, check the organisation, expiry and Code scope. If your organisation blocks PATs, ask the administrator about the policy rather than adding permissions.

Once connected, add another repository or select **Open workspace**.

### If GitHub sign-in works but repository access fails

GitHub sometimes says **404 (not found)** when it means “this account or app can't see that private repository.” Copilot sign-in alone doesn't install the app on a repository.

Open the repository on GitHub with the same account. If it opens, check that the app installation includes it and the owner has approved the requested permissions. If your organisation uses SAML single sign-on, [start an SSO session before authorising the app again](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user). Then retry **Connect repository**. You can also use a fine-grained PAT without changing your Copilot sign-in.

### Look after your token

Never put a PAT in a URL, log, issue or question to the model. To replace a token that's about to expire, create a new one, reconnect the same repository URL in Hodges and revoke the old token at the provider. **If a token leaks, revoke it immediately.** Removing the repository from Hodges doesn't invalidate the token elsewhere. See the [GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) or [Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops) token settings guide.

## Open a pull request

**Want to read the diff before sharing code with a model?** Turn off **Preferences → General → Automatically review PRs and files** before opening the PR. Automatic reviews are on by default.

A review sends the PR title, description, file paths and changes (including documents) to your model provider. A file review can also send unchanged lines and excerpts from related files to check a serious concern. The overview can include text from reviewed files. Reviewing the latest commit sends its message and changes too. This is the same whether you start the review or Hodges starts it for you. If the material contains credentials or sensitive customer data, leave reviews off, read the diff yourself and keep those details out of chat.

Choose a repository in the workspace. Its queue shows open PRs in the order GitHub or Azure DevOps returns them, not the order you should review them. Each card shows the target branch, commits ahead (**↑**) and behind (**↓**), and the last completed rating. A dash means “unknown”, not zero. Hover over the card for details.

Open a PR. If automatic reviews are off, select **Review PR** in **Overview** or on the queue card when you want an explanation. This doesn't submit a review to GitHub or Azure DevOps.

**Looking for a new push?** Use **Refresh PR**, or **Refresh all pull requests** beside the repository picker. The queue doesn't update on its own. Refresh asks the repository what's changed, updates the cards and removes closed PRs. It doesn't call the model. Hover over a card to see what changed.

## Read the results

Start wherever your question takes you. **Overview** explains how the changes fit together. **Files** puts each explanation beside the lines it describes. **Commits** helps you see what the latest push changed. File reviews appear before the overview because Hodges uses them to write it. You don't need to keep a particular tab open.

Suppose a coding agent changed the editor, storage and tests. The PR says, “Keep the user's draft when a save fails.” Here's how to check that claim:

1. **Pick one case.** If the save times out, you'd expect the draft to stay in the editor. Look in **Files** for the code that clears it.
2. **Follow the error back.** What does storage return on a timeout, and what does the editor do next? Compare the lines with the explanation in **Overview**. If a step is unclear, choose **Explain these lines**. If the caller isn't in the diff, open it in the repository.
3. **Check what matters.** A successful-save test won't tell you whether the draft survives a timeout. Find or run a test for the failure case. If the answer is still unclear, you now have a specific question for the author.

That's the [Human-First Engineering](https://humanfirstengineering.dev/framework) idea behind Hodges: use the explanation to find the evidence, then make your own decision.

### Overview: understand the change

Read the summary for the purpose of the PR and any concerns that remain. Then check **coverage** beneath it. If a diff was unavailable, or part of a large change had to be left out, the summary can't settle a question about that code. Expand **Risk by area** to see the reasons behind the rating.

The **Description** badge answers a different question: do the PR title and description match what changed? **Clear**, **Good**, **Misleading** and **Incorrect** describe the text, not whether the code is safe. If the description is blank, Hodges shows **No description provided** instead of a badge. It still reviews the changes; a clear title isn't a substitute for a description.

### Files: follow a finding to the diff

Open **Files** to see ratings as they arrive. The tab shows the highest file rating. Within **Code**, **Configuration** and **Documentation**, the files with the highest risk come first. Images (including SVGs), data files (`.csv`, `.tsv`, `.avro`, `.parquet`) and PDFs appear separately. Hodges doesn't review their contents. If they're the only changes, there's no model review or rating.

Expand a file and switch between **Risk by area** and **Diff**. The first tells you why the file got its score; the second lets you check that reason against the code. Switching doesn't call the model. To copy a file's path, hover over or focus its header. The arrows in the file toolbar take you to the next or previous **reviewed file**.

**Local review notes** mark the lines behind a Risky or Dangerous finding. Jump to the first note from the top of the diff, then use the arrows **on the note** to move between findings in that file. A note on a deleted line explains what could break _because the line is gone_. No serious finding means no note. You can copy a note or a review summary, but Hodges doesn't send either to the PR.

### Commits: check the latest update

If you've already read the PR, you may only want to know what the latest commit added. Open **Commits** and expand the latest commit (the **head**). Its review compares that commit with the one immediately before it, using the first parent for a merge commit. **Review history** keeps earlier explanations separate from the current rating.

By default, Hodges reviews the head after the PR overview. To do this only when you need it, turn off **Preferences → General → Review the head commit after a PR review**, then choose **Review commit** yourself.

### Interpret a rating

| Score | Rating    | What it means                                                                                  |
| ----- | --------- | ---------------------------------------------------------------------------------------------- |
| 0     | OK        | The review found no added risk. A typo fix can be OK.                                          |
| 1     | Low       | Something can go wrong, but recovery is easy. For example, refreshing fixes a stale preview.   |
| 2     | Medium    | A task can break, but there's a practical way around it.                                       |
| 3     | Risky     | An important task can fail with no practical workaround, or recovery takes substantial effort. |
| 4     | Dangerous | The change could cause severe harm, such as permanently losing someone's work.                 |

**OK isn't approval to merge.** It's a statement about what the review found in the changes it could see. Three other labels are worth distinguishing:

- **Not reviewed:** There's no current review for your chosen model and length.
- **Not scored:** There wasn't enough evidence to score one area. Hodges doesn't count a gap as zero or as a risk.
- **Not rated:** There's no overall rating. Read the explanation: evidence may be missing, or a serious concern couldn't be confirmed.

Hodges rates what the change introduces, not every old problem in a file. Before reporting a serious file finding, it takes a second look for evidence that could prove the concern wrong. That check uses the diff and up to three related excerpts, such as a caller or a test. It isn't a search of the whole repository.

#### Where the score comes from

Different changes need different questions. For a setting, ask “Does the program actually read it?” For a recovery guide, ask “What happens to my data if I follow this step?” **Risk by area** shows the score and reason for each part of the review.

| Content                          | What to look for                                                                | Areas and weights                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Code                             | Follow an input, call or state change to the result a caller sees.              | Correctness and reliability 40%, security 25%, design and maintainability 20%, performance and resources 15%.       |
| Documentation                    | Follow the reader's task. Is the resulting guidance safe, complete and clear?   | Safety of guidance 40%, completeness and consistency 35%, clarity 25%.                                              |
| Configuration                    | Follow a setting to its consumer. Does the declared value actually take effect? | Validity and effective settings 30%, access and exposure 30%, consumer compatibility 25%, rollout and recovery 15%. |
| Mixed or incomplete PR or commit | Follow the combined change across files rather than averaging their ratings.    | End-to-end behaviour 35%, agreement across files 25%, safety and access 25%, rollout and recovery 15%.              |

Scripts and build files such as `Makefile` count as code. READMEs and logs count as documentation. Dockerfiles, workflow YAML, manifests, lockfiles and unrecognised file types count as configuration. If all the files in a PR or commit belong to one category, Hodges uses that category's scorecard.

Hodges rounds the weighted average of the areas it could score. But a real regression can't round down to OK, and a 3 or 4 in any area sets a minimum for the overall score. For example, an awkward sentence isn't a safety risk. A recovery step that deletes the reader's only backup can be Dangerous, however clear the rest of the guide is. Issues with clarity or completeness alone rate at most Medium. Hodges doesn't verify external facts.

A PR can't rate higher than its highest-rated file, and it can rate lower if another file resolves the concern. A commit review asks whether a serious finding still holds when you read the changes together. If another change makes the harm worse, the commit can rate higher. If Hodges can't confirm the concern, it leaves the commit unrated and explains why.

## Ask follow-up questions

Choose **Ask Hodges** on a PR, file or commit review. A specific question gets you an answer you can check: “When the save times out, which line stops the editor from clearing the draft?” The model can refer to the review, its changes and any file context it received. It can't search the rest of the repository or run a test for you. Asking a question doesn't change the rating.

For a question about a line, right-click it in **Files**. For several lines, drag across them and right-click the selection. **Selecting text sends nothing.** Choosing **Explain these lines** sends the lines and nearby changes to the primary model, even if the file hasn't been reviewed. The reply uses **Before** or **After** line numbers so you can find the spot. If Hodges already has an answer for this conversation, it opens that instead of calling the model again.

To pick up a discussion, select the speech bubble beside the file. **Current conversations** still match the review or lines you're reading. **Outdated conversations** are there for reference; check the current diff before relying on an old answer. Reading a saved chat doesn't call the model. Sending a follow-up shares your question, recent messages and saved evidence with the model for that conversation.

## Comment on selected lines

If you've checked a finding and want to raise it with the author, use **Comment on PR**. It opens the right file in your browser. **It doesn't draft or post a comment.** You decide what to say and post it with your own GitHub or Azure DevOps account.

Click the comment icon beside a line, or right-click the line and choose **Comment on PR**. For several lines, drag across the code or line numbers first, then use the same action on the selection. Press **Escape** in the diff to clear it.

- **GitHub** highlights the range in the PR diff. If you selected both removed and surviving lines, it highlights the surviving **After** lines. If you selected only removed lines, it highlights the **Before** lines.
- **Azure DevOps** opens the file in **Files**. If the selected lines no longer exist and Hodges can't match them to the new version, it opens the file without highlighting. Select the lines there before using the comment bubble.

Your usual repository permissions and any [Microsoft Entra Conditional Access policies](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/conditional-access-policies) still apply in your browser. Opening the link doesn't give Hodges write access.

## Revisit or rerun a review

**Coming back to the same PR?** If the latest commit hasn't changed, Hodges opens the saved PR review. You don't need to pay for another model call just to reread it.

**Has the author pushed changes?** By default, Hodges reviews new or changed files and updates the overview. It reuses finished file reviews and their chats when the evidence and settings still match, even if an earlier PR review was interrupted. The overview tells you how many files needed a new review. Earlier ratings are marked as previous until checked, and line notes appear only on the diff they refer to. The new head commit won't have a current rating until its own review finishes.

To choose when that work happens, turn off **Preferences → General → Re-review when the PR head changes**, or turn off automatic reviews altogether.

**Want a fresh explanation?** Choose **Review again**. On a completed PR at the same commit, this reviews the files again and writes a new overview. On one file, it reviews just that file and marks the overview out of date. In manual mode, choose **Review PR** when you're ready to update the overview. **Retry review** starts another attempt after a failure. Both actions make new model calls, unlike **Refresh PR**. Manually restarting closes the open file review and diff for that PR.

## Preferences and workspace

Press `Ctrl` + `P` for **Preferences**. Under **General**, you can change the theme, turn automatic reviews on or off, and choose how much detail you want to read. Select **Save** to apply your changes.

**Concurrent reviews** controls how many reviews can run at once (1–12, default 8). Files, PRs, commits and Rubberduck share that limit. If your machine is low on memory or your provider says you're sending requests too quickly, lower the number. Work already running will finish.

| Review length    | File review     | Small commit review | Small PR overview |
| ---------------- | --------------- | ------------------- | ----------------- |
| Short            | Up to 175 words | Up to 250 words     | Up to 300 words   |
| Medium (default) | Up to 275 words | Up to 350 words     | Up to 450 words   |
| Long             | Up to 475 words | Up to 550 words     | Up to 750 words   |

Choose **Short** for a quick read or **Long** for more room to explain how the change works. The limits cover both summary paragraphs together, not the scorecard or line notes. A simple change can still get a short explanation. PR and commit summaries get 50% more room at 8 reviewed files or 150 changed lines reviewed, and double the base limit at 25 files or 600 lines. File summaries keep the limit shown above.

In **General → Review guidance**, tell Hodges what would help you, for example: “Explain what this changes for someone using the old API.” Your guidance (up to 2,000 characters) goes to the model with new review and chat requests, so don't include secrets. It doesn't rewrite saved reviews or change what Hodges is allowed to do.

**Need more room for a diff?** Drag the queue or chat divider, or choose **View → Hide PR queue**. Your review and chat stay open. **Show PR queue** brings the list back. In narrow windows, Hodges shows one pane at a time and uses a unified diff, with added and removed lines in one column.

Use **View → Zoom in** (`Ctrl` + `+`) or **Zoom out** (`Ctrl` + `-`) to change the text size. Click the zoom percentage or press `Ctrl` + `0` to reset it. Hodges remembers the layout and zoom on this device. The desktop app also remembers its window size and position. You'll find **About Hodges** under **Help** on desktop or in the browser toolbar. **File → Exit** or `Ctrl` + `E` closes the desktop app.

## Manage access and saved data

- **GitHub asks you to sign in again:** Choose **Preferences → Account → Reconnect GitHub** and approve the new code. Try this before signing out: you won't have to add your repositories again.
- **You no longer need a repository:** Use the trash button beside the repository picker or in **Setup → Saved repositories**. This removes its address, saved access and cached data **from Hodges**. It doesn't delete the actual repository or revoke a PAT. Removing the last repository takes you back to Setup.
- **You're finished with an account:** Choose **Preferences → Account → Sign out**. This clears credentials, saved reviews and chats. Your preferences and saved repository addresses stay, but an address alone can't grant access. Next time, sign in and reconnect the repositories you want to use.

**Where is my work saved?** On desktop, `hodges.sqlite` in the app's user-data folder holds reviews and chats for up to 90 days, or less if space runs low. Credentials stay in the vault protected by the operating system. In the browser version, a session lasts one hour from sign-in. Keeping the [data directory or Docker volume](docs/local-data.md#sessions-and-storage) lets the same browser resume an unexpired session after a restart; it doesn't extend that hour. Protect the directory and its backups because reviews can contain private source code.

Desktop saves preferences in the app profile. Browser preferences belong to that browser, not to your GitHub account. Theme and layout stay on the device.

**If something fails:** Look for the action in the browser's developer tools under **Console**, in `logs\activity.log` in the Windows app's user-data folder, or in the [Docker logs](docs/local-data.md#startup-and-activity-logs). When reporting a problem, share the action, time and outcome. Don't share tokens, sign-in codes or a browser network trace.
