# Make reviews work for you

A quick check on familiar code calls for a different explanation from a first visit to an unfamiliar service. You can change how much Hodges explains, what it pays attention to and which models you hear from. Press `Ctrl` + `P` to open **Preferences**.

## Choose the length and focus

Under **General**, choose **Short**, **Medium** (the default) or **Long**, then **Save**. Choose Short when you want the main change; choose Long when you want more room to trace how it works. Length changes the summary, not what counts as risky. Larger PRs and commits get more room automatically. A simple change can still get a short explanation.

Use **General → Review guidance** for something more specific: “Explain what changes for callers of the old API” or “Answer in French.” Guidance goes with new reviews and chat requests. It doesn't rewrite saved reviews or grant new permissions. You have up to 2,000 characters; don't include secrets.

## Get a second opinion

One model is enough for most reviews. Under **Models**, choose from the Copilot models available to you, or enter your provider's model or deployment ID. Choose one your team allows you to share code with.

For a change with more than one plausible interpretation, try **Rubberduck**. Choose a specific primary model, then **Add model** to add one or two others. Each reads the same changes independently; the primary model normally brings their explanations together. Check the report for which models contributed. Follow-up questions go to the model named on the report, not to the whole group.

Using more models takes longer and uses more tokens. Agreement isn't proof: if two models say the timeout is handled, you can still ask them to point to the condition and check it yourself.

## Choose when to spend a model call

Turn off **Automatically review PRs and files** under **General** if you'd rather read the diff before deciding to review. There are also [separate choices for reviews after a push](updates.md#know-what-gets-reviewed-again).

If reviews compete for memory or the provider says you're sending requests too quickly, lower **Concurrent reviews**. It limits work across files, PRs, commits and Rubberduck (1–12, default 8). Work already running will finish.

## Make the diff easier to read

Drag the queue or chat divider, or choose **View → Hide PR queue** to give the diff more room. **Show PR queue** brings it back. Narrow windows show one pane at a time and put additions and deletions in one column. Use **View → Zoom in** or **Zoom out** to resize text, and `Ctrl` + `0` to reset it. Theme, layout and zoom stay on this device.

[Ask about specific lines](questions.md) · [Guide contents](../../USERGUIDE.md)
