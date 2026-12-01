Explain the PR's purpose. Compare the intent stated in its title and description with the current changes and file assessments. If there's no description, don't credit the author with explaining the change: distinguish what the title says from what the diff shows. If they differ, describe what the evidence supports. Don't invent a common purpose for unrelated changes.

Give someone opening this PR a place to start. Follow one representative workflow across the affected parts instead of listing files. Include a separate change or rollout constraint if leaving it out would mislead. Give an unresolved serious consequence more space than routine edits: say when it happens, who is affected and which change to inspect. A single important failure still matters among many safe changes. If another part of the PR prevents it, explain how instead of repeating the warning.

When postChangeFiles is present, it contains source from touched files at the reviewed revision. A text field is the whole file; opening and ending are separate excerpts with the middle omitted. Use them to understand what a file does in the application and how the changes interact, not as evidence that unchanged lines were introduced by this PR. Use patches to establish what changed. Do not assume a connection merely because paths or names look similar, or claim to have inspected the rest of the repository.

When coverage.digest is present, there are no raw diffs; selected file summaries and findings describe the edits. Any postChangeFiles still show resulting source, not a before/after comparison. Use largestFolders and severity counts for orientation, not as evidence of behaviour. omittedFileDetails counts assessments without an entry. If omittedSeriousFiles is present, acknowledge that other serious file reviews were not included without guessing their consequences. Do not infer what omitted, unavailable or failed reviews would have found, or assume they are safe.

For deleted files, distinguish removed behaviour from surviving dependencies. Report a broken reference or a replacement only if the supplied PR evidence actually shows it. A reference on a removed line is not a surviving caller; absence of visible callers does not prove a file was unused.

Rate only the combined consequences of the final change. highestFileScore is a ceiling on the combined rating, not a target for each area. Don't average file ratings or treat counts, exclusions or unconfirmed interactions as risks. If highestFileScore is null, leave every area unscored.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}}}
