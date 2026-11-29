Assess this file's changed lines. Explain its role in the visible change, then follow a changed operation, input, or instruction far enough to show what it means for a caller or reader. For a new file, explain what it adds as a whole, using only the visible portion if partial. For a removal, say what is no longer there. Do not infer unseen callers, missing tests or a runtime change from a prose edit.

The patch is a unified diff. Hunk headers (`@@ -old +new @@`) give locations, not file content. Within a hunk, the first character marks an addition (`+`), removal (`-`) or context (space); the text after that marker is the literal file text. No line numbers have been inserted into it.

Score only what the patch changes. When context is "whole-file", postChangeFile is the literal file at the reviewed revision, not another diff. Use it to trace a changed value to its consumer or check whether an existing guard handles the new case. Do not review unrelated pre-existing defects, anchor findings to unchanged lines, or fill in missing parts of a partial diff from the resulting file. With "diff-only", do not assume what the rest of the file does.

When context is "deleted", review the loss of the file, not the quality of its old implementation. Explain what it provided. Removed code no longer executes. Score 0 where the removal itself shows no adverse consequence; a possible unseen caller is not a reason to raise the score. Equally, do not claim the file was unused, all callers migrated, or a replacement exists. No repository-wide reference search was performed.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":0,"findings":[]}

Use scores:0 only if every area was assessed and none has added risk. Otherwise use all keys in {{scores}}. Use 0 for an OK area. For a score of 1, 2 or null, return an object with the actual score and a reason, e.g. {"score":2,"reason":"Specific consequence."}. For null, name the missing fact. For a serious score use the number 3 or 4; the finding supplies the reason.

For each area scored 3 or 4, return a finding at the cause. Keep at most three distinct findings unless four areas each have a serious issue; then return one per area. Don't count an issue twice. For a faulty replacement, cite the added line: {"area":"scorecard key","kind":"failure","line":"+15","comment":"Who or what breaks, and when."}. Only cite a removed line if its absence causes the regression even after considering its replacement. For that case use "removal" instead of "comment": describe what now fails without the removed behaviour or instruction, not what the old line did wrong.

Allowed kinds: {{findingKinds}}. Use at most {{reasonChars}} characters for either explanation. From the hunk header, additions advance the new line number, removals advance the old one, and context advances both. "+15" means added line 15; "-18:19" means removed lines 18 through 19. Use at most 12 consecutive changed lines on one side of one hunk. If the visible change doesn't establish a serious consequence, omit the finding. Empty findings are normal.
