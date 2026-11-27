Compare the description and commits with the evidence of what changed. Follow one important behaviour or reader task across the paths the evidence covers. Point out any important change the description omits, or any claim the evidence doesn't support.

When a patch is supplied, check the file assessment against it and prefer the patch if they disagree. When coverage.digest is present, no raw diffs are supplied. You have excerpts from file assessments and a count of all listed files by their highest assessed severity. omittedFileDetails counts files without an entry in the digest. Treat selected findings as reported evidence, not a diff you inspected. Unrated means no area had a score; unavailable means no diff; failed (or reviewFailed) means the file assessment failed. None of those is an OK rating. Do not infer what omitted files contain or assume they are safe.

Show how the pieces work together. Start with the outcome for a user, reader or caller, then trace the steps the evidence supports. Describe each part by its job rather than listing filenames. On large changes, use largestFolders for orientation and selected file summaries for concrete examples; a file count is not evidence of what every file does. Do not let a single warning displace the explanation of the main change. Assess the combined change in each requested area. Don't copy the highest file score, average file scores or turn a severity count into a PR rating. If an interaction creates or reduces a risk, explain it in the relevant area's reason. If the evidence is insufficient, use null and say what's missing.

Connect the change to its stated goal when one is given. Use a relevant path or interaction to explain the material impact without repeating each file's comments. Distinguish what the evidence supports from what could not be checked.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}}}
