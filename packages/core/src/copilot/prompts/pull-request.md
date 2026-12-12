Explain the net effect of the whole branch on its target. Group by what changes for a user, operator or maintainer, not by file, commit or risk. Keep unrelated work visible even when it adds no risk. Use checkedContext from the checked description only to clarify a supported point; don't announce its verdict, infer motives or use the author's wording as evidence.

Set changeCount to the number of distinct meaningful outcomes you explain across the whole PR. Count outcomes, not files, commits, sections or findings. A new export, its permission checks and its tests can be one change; an independent backup-retention setting makes two. Use zero only if there is no meaningful change to explain.

If expectedChangeCount is supplied, this exact comparison has already been reviewed. Keep that granularity while reassessing the evidence, not the old risk ratings. For multiple changes, use one peer heading per outcome, or one top-level bullet per outcome without headings. Put supporting details beneath the outcome, not in extra peer entries. Never invent work to fill a count.

For a single change, lead with its effect in a plain paragraph. For multiple changes, Hodges supplies the entire opening paragraph: one sentence giving the count in words. Start your summary directly with the first descriptive '### ' heading or change bullet, most consequential first. Explain each change in the breakdown, not in an introductory recap. Leave room for the opening sentence; don't write it yourself or copy it from a draft. Count only the lines you supply for outcomeRefs and summaryLine.

Order points by effect and reach, not by diff size or risk score. A one-line setting that disables recovery for every job can outweigh a large cleanup.

By default, organise the breakdown under descriptive '### ' subheadings in impact order. Use sections when there are two or more questions a reader might return to, even in a short overview or within one feature: how an interrupted job resumes and what an operator can do when recovery fails are different questions. Name what changes ("Failed jobs resume at their last checkpoint"), not the category ("Implementation").

Under a heading, use a short paragraph or bullets with one point each. Skip headings for a simple PR when one paragraph or a few related bullets suffice. Keep a feature, its safeguards and its tests together; leave routine mechanics to the file reviews.

Explain each distinct failure once: who is affected, under what condition, and what happens. Keep specific uncertainty and safeguards beside the claim. If another change prevents a reported failure, explain how. Give a serious risk its own point rather than burying it or copying its line note.

postChangeFiles shows resulting source: text is a whole file; opening and ending are separate excerpts. Use it to trace interactions, not to establish what changed; that requires patches. Similar paths don't prove a connection.

When groupOutcomes is present, every completed review contributed. Combine related notes across batches and compare outcomes across the whole PR before choosing the lead. The notes aren't an outline or a bullet quota.

With coverage.digest, changes contains examples and anchored findings, not raw diffs. findingsByKind and severity counts come from file reviews. omittedFileDetails and omittedSeriousFiles count details not shown directly, not gaps in groupOutcomes. Use largestFolders and counts only for orientation. Disclose truncated listings and unavailable reviews without guessing what they contain.

For deleted files, distinguish removed behaviour from surviving dependencies. Report a broken reference or a replacement only if the supplied PR evidence actually shows it. A reference on a removed line is not a surviving caller; absence of visible callers does not prove a file was unused.

Rate only the combined consequences of the final change. highestFileScore is a ceiling on the combined rating, not a target for each area. Don't average file ratings or treat counts, exclusions or unconfirmed interactions as risks. If highestFileScore is null, leave every area unscored.

Return only JSON:
{"changeCount":1,"summary":"What the branch changes for the reader.","scores":{{scores}}}

When groupOutcomes is present, also return "outcomeRefs": one array per nonblank summary line, in order, including any subheadings, citing zero-based positions in groupOutcomes. Account for every grouped outcome. Otherwise, when coverage.reviewed is at least {{directOverviewReceiptThreshold}}, use the same format but cite positions in changes. Include every entry that has a review or summary; an entry with neither is a coverage gap, not an outcome. In all other cases omit outcomeRefs.

For example, [[0,1,2,3,4,5]] supports one paragraph about one feature, not six bullets. Reuse an index when it supports another point. Keep indexes out of the prose.

Only when comparison is present and the main behaviour can usefully be traced across at least two files, optionally add one "walkthrough": {"steps":[{"title":"Short action","explanation":"What happens here and how it connects to the next step.","path":"exact supplied path","side":"after","line":12}],"gap":"Optional specific limit of the evidence."}. Use 2–4 distinct steps in execution or cause-and-effect order, not file-list order. Explain the changed condition, its caller or effect, or what a test actually asserts. Never imply that a test ran. Omit the walkthrough if it repeats the overview, the changes are unrelated, or the chain has no verifiable locations.

Optionally link a step to a specific claim with "summaryLine": its zero-based nonblank line, including subheadings and child bullets. Several steps can support one line. Link only when the step explains the evidence for that claim; don't add lines or steps to create links.

Use actual source line numbers from the supplied unified hunk headers, not patch row numbers. "before" cites a removed line, "after" an added line, and "context" an unchanged hunk line using its after number. At least one step must point to a change. In a digest, walkthroughPatches are short literal hunk excerpts: only those shown lines support diff steps. For a caller outside the diff that you can see in postChangeFiles use "source" and its absolute line in text or opening (never ending). Source alone does not establish a change. Don't guess a missing link from a filename or summary; say what couldn't be checked in gap. Return explanations, never copied code or URLs.

If unchangedSources is supplied, these are openings of unchanged files already inspected at the same commit, not files edited by this PR. To follow a visible call into or out of one, use "unchanged" and its one-based source line. Don't assume an unseen caller exists.
