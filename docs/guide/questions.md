# Ask Hodges about a change

If an explanation skips the step you're trying to understand, you don't have to ask for a whole new review. Start with the smallest question you can check against the code.

## Ask about a review or a few lines

Choose **Ask Hodges** on a PR, file or commit review. For example: “I see how storage reports a timeout. Where does the editor use that result?” Hodges can use the review, its changes and the file context it received. It can't search the rest of the repository or run a test. Asking doesn't change the rating.

Choose the review that has the evidence: the **PR** for how changes fit together, the **file** for one error handler, or the **commit** for what the latest fix did differently. You can also ask a broader question like “What makes an operation safe to retry?” Hodges can answer from general knowledge, but if you ask about a service outside the supplied changes, you'll need to provide that context.

After you send a question, **Hodges is thinking** appears in a reply bubble. The answer takes its place as it arrives. If the model times out or hits a temporary problem, Hodges clears the unfinished text and [retries](review-order.md#how-long-will-hodges-wait). You don't need to resend your question. Only the completed reply is saved.

If you already know the spot, right-click a line in **Files**, or drag across several lines and right-click the selection. **Selecting text sends nothing.** Choosing **Explain these lines** sends the selection and nearby changes to the primary model, even if the file hasn't been reviewed. The reply cites **Before** or **After** line numbers so you can check it. If that conversation already has an explanation, Hodges opens it without another model call.

## Copy a message

To keep a question or answer for your own notes, use the copy icon beside the speaker's name. It copies only that message, including any Markdown or code blocks. For a live reply, the icon appears when the answer finishes.

## Return to a conversation

**Conversations** opens your chats with Hodges. To read what people posted on the PR, see [Read user comments](first-review.md#read-user-comments) instead.

The toolbar reopens the last chat you used for this PR, or the most recent current chat if the last one is out of date. In **Files**, an expanded file takes priority: Hodges looks for that file's chat, including questions about selected lines. Reading an earlier exchange doesn't call the model again.

Use the back arrow to browse other conversations. Selecting a file discussion also opens its file if it's still in the PR. If the file is gone, you can still read the transcript. The default name for the current PR chat is **Asking Hodges...**.

Choose **New conversation** after a reply to start typing straight away with the same review or selected lines but none of the earlier messages. The previous transcript is saved in **Conversation history** under its opening question. In the background, Hodges asks the model for a short title using that question and a brief excerpt of the first reply. If no title comes back, the opening question stays. Reading history doesn't generate another title.

**Current conversations** accept follow-ups. Archived chats and chats tied to earlier reviews are read-only. Only archived transcripts have a trash button: deleting one is permanent, but doesn't change your review or current chat. Choose **Conversations** again to close the panel. If a review is waiting or running for this PR, the button can close the panel but can't reopen it until the review finishes.

A follow-up sends your question, the saved review evidence and up to the last six question-and-answer pairs. If you need the model to consider an older detail, quote it in your question. [How long chats stay available](saved-work.md) depends on where you use Hodges.

For example, yesterday's answer may describe a line that cleared the draft. After a fix, use that conversation to remember the failure you were checking, then select the replacement lines to ask about today's behaviour. The old answer isn't evidence about the new code.

## Raise a point with the author

Click the comment icon beside a line, or select several lines, right-click and choose **Comment on PR** (**Comment on MR** on GitLab). Press **Escape** to clear a selection. The shortcut opens the provider's website:

- **GitHub** highlights the selected range. For a mix of removed and surviving lines, it highlights the surviving lines. For a deletion alone, it highlights the old lines.
- **GitLab.com** opens **Changes** at the first selected line. Select the rest of the range there if you need it.
- **Azure DevOps** opens the file and highlights the lines when it can match them. Otherwise, select the lines on the website.

You write and post the comment under your own account. Hodges doesn't draft or send it.

[Catch up after a push](updates.md) · [Guide contents](../../USERGUIDE.md)
