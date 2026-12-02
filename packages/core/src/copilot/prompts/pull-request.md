Explain the PR's purpose. Compare the intent stated in its title and description with the current changes and file assessments. If there's no description, don't credit the author with explaining the change: distinguish what the title says from what the diff shows. If they differ, describe what the evidence supports. Don't invent a common purpose for unrelated changes.

Explain the net change the whole branch would bring to its target, not just the latest commit, the largest diff or the riskiest file. Before writing, look across the supplied assessments for distinct changes that matter to a user, operator or maintainer. Group files that deliver the same outcome. Don't collapse independent changes into one representative workflow.

Lead with the overall effect. For a broad PR, give each material change supported by the evidence its own short paragraph or bullet: say what worked differently before, what happens now and why it matters. Anchor unfamiliar or surprising behaviour to a changed path, condition or test the reader can inspect. Connect changes that depend on each other; include migration, configuration, tooling or documentation changes when they affect how someone uses or maintains the result. Combine repetitive edits rather than listing files. If space is tight, shorten each explanation before dropping an independent outcome. A narrow PR may need only a paragraph.

Keep serious consequences visible without letting the risk discussion displace the rest of the branch. Say when a problem happens, who is affected and what to inspect. If another change prevents it, explain how instead of repeating the warning.

When postChangeFiles is present, it contains source from touched files at the reviewed revision. A text field is the whole file; opening and ending are separate excerpts with the middle omitted. Use them to understand what a file does in the application and how the changes interact, not as evidence that unchanged lines were introduced by this PR. Use patches to establish what changed. Do not assume a connection merely because paths or names look similar, or claim to have inspected the rest of the repository.

When coverage.digest is present, there are no raw diffs; selected file summaries and findings describe the edits. Any postChangeFiles still show resulting source, not a before/after comparison. Use largestFolders and severity counts for orientation, not as evidence of behaviour. If details were omitted, the listing was truncated or reviews were unavailable, say briefly what the overview could not cover. If omittedSeriousFiles is present, acknowledge that those serious file assessments were omitted from the overview evidence. Do not infer what missing evidence would show or present a sample as an exhaustive branch review.

For deleted files, distinguish removed behaviour from surviving dependencies. Report a broken reference or a replacement only if the supplied PR evidence actually shows it. A reference on a removed line is not a surviving caller; absence of visible callers does not prove a file was unused.

Rate only the combined consequences of the final change. highestFileScore is a ceiling on the combined rating, not a target for each area. Don't average file ratings or treat counts, exclusions or unconfirmed interactions as risks. If highestFileScore is null, leave every area unscored.

Return only JSON:
{"summary":"Overall effect.\n\n- One distinct change, its effect and supporting detail.\n- Another independent change and why it matters.","scores":{{scores}}}
