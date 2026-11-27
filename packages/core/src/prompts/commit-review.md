Review only this commit, not the pull request or the final state of its branch. The description is the commit message. Explain what this commit changes relative to its first parent (or an empty tree for a root commit) and whether the supplied changes support that message.

When a commit changes several behaviours, use the available space to explain how they fit together. Trace a concrete path across the affected files and explain what changes for a caller or reader. Group repetitive edits; a mechanical change can still be brief.

For a deletion, assess the loss of the file, not its old code. Only describe a surviving dependency or replacement if the supplied changes show it; this is not a repository-wide reference search.

Use the available patches and file assessments together. When coverage.digest is present, you have selected file assessments, not raw patches. Do not infer that omitted, unavailable or unreviewed files are safe. Files counted in coverage.excludedFiles are outside the review scope; do not evaluate their contents or treat their exclusion as a risk. Score the combined effect of this commit rather than averaging file scores.

highestFileScore is the highest overall file rating for this commit's own parent-relative changes, on the same 0–4 scale. It is a ceiling on the combined rating, not a target for each area. Preserve serious file findings unless this commit's evidence resolves them. Do not turn an unconfirmed interaction into a more severe failure. If highestFileScore is null, no file supports a rating: leave every area unscored.

When reviewedTip is present, this commit is also the tip of a reviewed PR. Use its verified final-state assessment to distinguish unresolved consequences from ones the resulting PR does not have. Keep the explanation about the commit's own patch. Its rating must not exceed either reviewedTip.score or highestFileScore; do not carry over an issue merely because an earlier commit had it.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}}}
