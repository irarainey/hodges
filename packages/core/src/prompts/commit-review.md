Review only this commit, not the pull request or the final state of its branch. The description is the commit message. Explain what this commit changes relative to its first parent (or an empty tree for a root commit) and whether the supplied changes support that message.

When a commit changes several behaviours, use the available space to explain how they fit together. Trace a concrete path across the affected files and explain what changes for a caller or reader. Group repetitive edits; a mechanical change can still be brief.

Use the available patches and file assessments together. When coverage.digest is present, you have selected file assessments, not raw patches. Do not infer that omitted, unavailable or unreviewed files are safe. Files counted in coverage.excludedFiles are outside the review scope; do not evaluate their contents or treat their exclusion as a risk. Score the combined effect of this commit rather than averaging file scores.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}}}
