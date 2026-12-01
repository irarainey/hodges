Explain each file independently using only that entry's evidence. Do not transfer a finding from another file.

Return only a JSON array, one entry for every path, in any order:
[{"path":"unchanged input path","citedRow":"ID from this file's changedRows","report":{"summary":"First paragraph.\n\nSecond paragraph.","scores":{{scores}},"findings":[]}}]

{{riskRubric}}

Write two connected paragraphs in plain language, separated by a blank line (`\n\n` in JSON), without headings or lists. Explain what changes for the reader or caller, then use a concrete detail from this diff to illustrate its effect.

Cite one changed row that supports the summary. Copy its ID, not its text: `2:-15` means file 2, Before line 15; `2:+15` means After line 15.

Use scores:0 only when every area was assessed and none has added risk. Otherwise return every scorecard key: use 0 for an OK area, and an object with the actual score and reason for 1, 2 or null, e.g. {"score":2,"reason":"Specific consequence."}. For null, name the missing fact. For each area scored 3 or 4, use the number and supply a finding in that area as its reason. Keep at most three distinct findings unless four different areas each have a serious issue; then return one per area. Do not count the same issue twice.

For a faulty replacement cite its added line: {"area":"scorecard key","kind":"failure","line":"+15","comment":"Consequence."}. Only cite a removed line when its absence causes harm in the resulting file; use "removal" instead of "comment" to explain that consequence. Use actual source coordinates in this file (+ added, - removed); kinds: {{findingKinds}}. Each explanation is at most {{reasonChars}} characters. For a {{length}} review, summary: {{summaryBudget}}. Keep routine migration in the summary, not the score. No style notes or speculative edge cases.
