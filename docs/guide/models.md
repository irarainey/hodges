# Choose review models

The provider you connected supplies the models; the **primary model** is the one you want to explain changes. One is enough for a complete review. Choose it under **Models** during setup, or change it later under **Preferences → Models**.

## Start with one model

- **GitHub Copilot:** Keep **Copilot default** if you don't need a particular model. To choose one, open **Copilot model**. The list comes from your account, so it may differ from a teammate's. If loading fails, use **Retry loading models**.
- **Your own provider:** Leave **Model or deployment ID** blank to use the default from your connection. To override it, enter an ID your provider makes available to that account. For Azure, use your deployment ID.

In setup, choose **Continue to repositories** when you're happy with the selection. To inspect a diff before sharing changes with a model, turn off [automatic reviews](preferences.md#review-runs) before opening your first PR.

## Get a second opinion with Rubberduck

**Rubberduck** gives a second or third model the same change to read independently. The lead model brings their answers together. Those extra calls can take longer and use more of your model allowance. It's another perspective, not a vote on whether to merge.

1. Choose a **specific** primary model rather than the default. Under **Rubberduck**, select **Add model** and choose a different model (or enter its ID).
2. Add one more if useful: the maximum is **three models in total**. Choose **Continue to repositories** in setup or **Save** in Preferences. To return to a single model, use **Remove** beside each additional one.
3. Read the resulting explanation against the diff. If fewer models contributed than you selected, review details tell you. A follow-up chat goes to the model for that report, not to the whole group.

### What three models do for one file

Imagine the first model thinks a retry keeps the draft, while the second says that a timeout still clears it. For a diff that fits in one change block, here's what happens with three models selected:

1. **Three independent reads.** Each model gets the same file evidence and writes its own assessment without seeing the others' answers. The reads can overlap if your [concurrency limit](preferences.md#how-many-calls-run-at-once) allows it.
2. **One pass to combine the drafts.** The lead model, normally your primary, checks the drafts against the original evidence. It follows the timeout path rather than averaging three scores. With all three models responding, that's four calls before any retries or the check below.
3. **A check on a serious claim.** If the combined assessment still identifies a Risky or Dangerous finding, one model checks it again with related code when available. Three models repeating a claim isn't evidence that the draft is lost.

For a larger diff, Hodges [reviews the file in blocks](first-review.md#when-a-file-is-reviewed-in-blocks). The PR title and description aren't part of those file assessments. In a whole-PR review, the same panel [checks the wording separately](review-order.md#2-description-does-the-wording-match-the-files), then writes the overview. If the file summaries need combining first, only the primary model does that work. A commit review also uses the selected panel, but doesn't check the PR description.

### If a model doesn't answer

GitHub Copilot's model list can change. When you review with a specific model, Hodges checks whether your account still has access. If a selected model is missing or disabled, the review names it and continues with the remaining models, in the order you chose. If none are available, Hodges stops rather than sending your review to a model you didn't select.

Your saved choices stay in place. Retry the review after access returns, or open **Preferences → Models** to choose a replacement. **Refresh model list** checks what your account can use now. If the list itself can't load, Hodges still tries your selected models.

Hodges can retry a temporary failure without asking models that answered to start over. If the primary model is unavailable, the first model in your list that returned a usable draft takes the lead. If only one draft is usable, or the lead can't combine the drafts, you see the lead's draft and a note explaining why. If no model returns a usable draft, the assessment fails.

Changing models doesn't rewrite a saved overview or mark its risk out of date. To get a fresh assessment with your new selection, choose **Review all files again** in the PR toolbar. For a question about an existing review, choose **Ask Hodges** on that review instead.

**Next: [Connect a repository](repository-access.md)** · [Guide contents](../../USERGUIDE.md)
