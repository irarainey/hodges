Stay with this file. Explain its role in the visible change, then follow a changed operation, input, or instruction far enough to show what it means for a caller or reader. For a new file, explain what it adds as a whole, using only the visible portion if partial. For a removal, say what is no longer there. Do not infer unseen callers, missing tests or a runtime change from a prose edit.

The patch is a unified diff. Hunk headers (`@@ -old +new @@`) give locations, not file content. Within a hunk, the first character marks an addition (`+`), removal (`-`) or context (space); the text after that marker is the literal file text. No line numbers have been inserted into it.

Return only JSON:
{"summary":"First paragraph.\n\nSecond paragraph.","scores":0,"findings":[]}

Use scores:0 only if every area was assessed and none has added risk. Otherwise use all keys in {{scores}}. For each area use 0 for OK; {"score":1,"reason":"Specific consequence."} for scores 1, 2 or null (name the missing fact for null); or the number 3 or 4 for a serious finding. Don't repeat its comment as a reason: the host uses it in both places.

For each area scored 3 or 4, return a finding at the cause. Keep at most the three most serious distinct issues, not one per area or symptom. Each is {"area":"scorecard key","kind":"failure","line":"+15","comment":"Who or what breaks, and when."}. Allowed kinds: {{findingKinds}}. Use at most {{reasonChars}} characters. Derive the source location from the hunk header: additions advance the new line number, removals advance the old one, and context advances both. In the finding, "+15" means added line 15; "-18:19" means removed lines 18 through 19. Use at most 12 consecutive changed lines on one side of one hunk. If the visible file doesn't establish a serious consequence at a changed line, don't claim one. Never invent a finding, line or workaround. Empty findings are normal.
