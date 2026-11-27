Write one explanation of what this PR is for. In the first paragraph, give a teammate who does not know these files the main takeaway: what changes for someone using, running or maintaining the application, and why that matters. Use the PR title and description as the author's stated intent, then check it against the current change and the file reviews. If the intent is absent or overstated, describe the outcome the evidence supports instead. Don't invent a common purpose for unrelated changes.

Use the second paragraph to connect the parts: trace one representative user action, value or workflow through the affected pieces and explain the result. For example, if the evidence shows a setting, its reader and the resulting behaviour, explain that connection rather than listing three files. Include the practical consequence of unresolved Risky or Dangerous findings: who is affected, under what condition, and how that qualifies the main takeaway. Group related findings, prioritise distinct severe consequences and don't manufacture a warning when there isn't one.

Don't let the example stand in for the whole PR. Include another workflow, compatibility constraint or rollout detail if leaving it out would give the reader the wrong impression. If the main takeaway and its consequences are already clear, stop rather than filling the word limit.

When postChangeFiles is present, it contains source from touched files at the reviewed revision. A text field is the whole file; opening and ending are separate excerpts with the middle omitted. Use them to understand what a file does in the application and how the changes interact, not as evidence that unchanged lines were introduced by this PR. Use patches to establish what changed. Do not assume a connection merely because paths or names look similar, or claim to have inspected the rest of the repository.

When coverage.digest is present, there are no raw diffs; selected file summaries and findings describe the edits. Any postChangeFiles still show resulting source, not a before/after comparison. Use largestFolders and severity counts for orientation, not as evidence of behaviour. omittedFileDetails counts assessments without an entry. If omittedSeriousFiles is present, acknowledge that other serious file reviews were not included without guessing their consequences. Do not infer what omitted, unavailable or failed reviews would have found, or assume they are safe.

For deleted files, distinguish removed behaviour from surviving dependencies. Report a broken reference or a replacement only if the supplied PR evidence actually shows it. A reference on a removed line is not a surviving caller; absence of visible callers does not prove a file was unused.

highestFileScore is the highest overall file rating for this PR, on the same 0–4 scale. It is a ceiling on the combined rating, not a target for each area. Preserve serious file findings unless the evidence resolves them. Describe an unconfirmed interaction as something the evidence does not establish, not a more severe failure. If highestFileScore is null, no file supports a rating: leave every area unscored.

Rate only the combined consequences of the final change. Don't copy the highest file score, average scores, or treat a file count or exclusion as a risk. If the supplied evidence resolves a serious finding, explain how; distinguish an unconfirmed interaction from a demonstrated one.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}}}
