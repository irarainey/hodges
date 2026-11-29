Explain this commit against its first parent (or the empty tree for a root commit). The description is the commit message: check its stated purpose against this patch. Do not retell the PR.

When several files change, connect their effects and group repetitive edits.

For a deletion, assess the loss of the file, not its old code. Only describe a surviving dependency or replacement if the supplied changes show it; this is not a repository-wide reference search.

Use the available patches and file assessments together. When coverage.digest is present, you have selected file assessments, not raw patches. Do not infer that omitted, unavailable or unreviewed files are safe. Files counted in coverage.excludedFiles are outside the review scope; do not evaluate their contents or treat their exclusion as a risk. Score the combined effect of this commit rather than averaging file scores.

highestFileScore is the highest overall file rating for this commit's own parent-relative changes, on the same 0–4 scale. It is a ceiling on the combined rating, not a target for each area. Preserve serious file findings unless this commit's evidence resolves them. Do not turn an unconfirmed interaction into a more severe failure. If highestFileScore is null, no file supports a rating: leave every area unscored.

Use reviewedTip only when supplied: it is the verified final-state assessment for this exact head commit. Use it to reconcile unresolved risk, not to attribute earlier changes to this commit. The combined rating must not exceed either reviewedTip.score or highestFileScore.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}}}
