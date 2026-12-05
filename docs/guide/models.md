# Choose review models

The provider you connected supplies the models; the **primary model** is the one you want to explain changes. One is enough for a complete review. Choose in **Setup → Review model** now, or change your choice later under **Preferences → Models**.

## Start with one model

- **GitHub Copilot:** Keep **Copilot default** if you don't need a particular model. To choose one, open **Copilot model**. The list comes from your account, so it may differ from a teammate's. If loading fails, use **Retry loading models**.
- **Your own provider:** Leave **Model or deployment ID** blank to use the default from your connection. To override it, enter an ID your provider makes available to that account. For Azure, use your deployment ID.

With one model selected, choose **Continue to repositories** to finish this step. If you'd rather inspect the diff before sharing changes with a model, turn off [automatic reviews](preferences.md#choose-when-to-spend-a-model-call) before opening your first PR.

## Get a second opinion with Rubberduck

**Rubberduck** gives a second or third model the same change to read independently. The lead model brings their answers together. This takes more model calls: allow for the extra time on a local machine or the extra usage on a paid plan. It's another perspective, not a vote on whether to merge.

1. Choose a **specific** primary model rather than the default. Under **Rubberduck**, select **Add model** and choose a different model (or enter its ID).
2. Add one more if useful: the maximum is **three models in total**. Choose **Continue to repositories** in setup or **Save** in Preferences. To return to a single model, use **Remove** beside each additional one.
3. Read the resulting explanation against the diff. If fewer models contributed than you selected, review details tell you. A follow-up chat goes to the model for that report, not to the whole group.

### What three models do for one file

Imagine the first model thinks a retry keeps the draft, while the second says that a timeout still clears it. For a diff that fits in one change block, here's what happens with three models selected:

1. **Three independent reads.** Each model gets the same file evidence and writes its own assessment without seeing the others' answers. The reads can overlap if your [concurrency limit](preferences.md#how-many-calls-run-at-once) allows it.
2. **One more pass to resolve differences.** The lead model, normally your primary, receives the usable drafts and the original evidence. Its job is to check the timeout path, not to take a vote or average three scores. You see one assessment. With all three responding, that's **three draft assessments plus one combining pass** for that file, before any retries or serious-finding check.
3. **A check on a serious claim.** If the combined assessment still identifies a Risky or Dangerous finding, one model checks it again with related code when available. Three models repeating a claim isn't evidence that the draft is lost.

For a larger diff, Hodges reviews the change in blocks, then combines their summaries into one file explanation. The panel also reviews the PR description and writes PR and commit overviews. On a large PR, the primary model [combines the file summaries](review-order.md#3-overview-how-do-the-edits-work-together) first, so each panel member gets the same evidence for the overview.

### If a model doesn't answer

Hodges can retry a temporary failure without asking the successful reviewers to start over. If the primary is unavailable, the first usable reviewer in your chosen order leads. With only one usable draft, or if combining the drafts fails, the result uses the lead's draft and reports the reduced coverage. If none returns a usable draft, that assessment fails; Hodges doesn't present it as agreement.

Changing models doesn't rewrite a saved overview or mark its risk out of date. To get a fresh assessment with your new selection, choose **Review again** in the PR toolbar. For a question about an existing review, choose **Ask Hodges** on that review instead.

**Next: [Connect a repository](repository-access.md)** · [Guide contents](../../USERGUIDE.md)
