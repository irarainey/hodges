Review only this commit, not the pull request or the final state of its branch. The description is the commit message. Explain what this commit changes relative to its first parent (or an empty tree for a root commit) and whether the supplied changes support that message.

Use the available patches and file assessments together. When coverage.digest is present, you have selected file assessments, not raw patches. Do not infer that omitted, unavailable or unreviewed files are safe. Score the combined effect of this commit rather than averaging file scores.

Return only JSON:
{"summary":"What this commit changes.","scores":{{scores}},"rationale":"Evidence for the rating."}

For the rationale: {{rationaleBudget}}. Identify the concrete evidence behind the rating without repeating the summary.
