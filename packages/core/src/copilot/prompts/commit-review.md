Explain this commit against its first parent (or the empty tree for a root commit). The description is the commit message: check its stated purpose against this patch. Do not retell the PR.

When several files change, connect their effects and group repetitive edits. Compare the old and new behaviour across the commit, tracing renames from previousPath to path and checking for replacements elsewhere. If this is mainly a refactor, say what moved and what stayed the same. Highlight any actual behaviour change separately. A missing diff doesn't prove equivalence.

State each distinct risk once at the task level, with its trigger and consequence, rather than copying the same file note from several assessments. Keep the decisive cause clear and distinguish independent failures. Put a specific missing link beside the claim it limits; don't turn an unshown caller or test run into a confirmed failure or success.

For a deletion, assess the loss of the file, not its old code. Only describe a surviving dependency or replacement if the supplied changes show it; this is not a repository-wide reference search.

Use the available patches and file assessments together. In a digest, changes contains selected assessments rather than raw patches; commitMinimum can still include a diff excerpt. Treat post-change source as context, not as newly added lines. Do not assume omitted or unavailable files are safe. Excluded files are outside scope. Score the combined effect rather than averaging files.

If commitMinimum is supplied, independently test its line finding against the commit, including the other serious findings. Trace the trigger, consumer and any safeguard or replacement. Explain the decisive evidence, not just the file score. A confirmed finding sets a minimum, not a fixed rating: rate higher only if another reviewed change makes the harm more severe. If nothing substantiates that minimum, leave the commit unscored and explain what contradicts it or is missing. Include checkedPaths in the JSON: one to four supplied paths you used, including the minimum finding's file.

Otherwise highestFileScore caps the combined rating. If null, leave every area unscored. When present, reviewedTip describes the whole PR at this head. Do not attribute earlier changes to this commit; its rating also caps the commit unless commitMinimum is supplied.

Return only JSON (add checkedPaths only for commitMinimum). To raise a Risky minimum to Dangerous, also cite the other changed file in checkedPaths and supply `"escalation":{"path":"other file","line":"+15"}`. Use a signed changed line from its supplied patch or anchored digest findings. Explain how that change makes the harm more severe; a filename alone is not evidence.
{"summary":"What this commit changes relative to its parent.","scores":{{scores}}}
