# Ask Hodges about a change

If an explanation skips the step you're trying to understand, you don't have to ask for a whole new review. Start with the smallest question you can check against the code.

## Ask about a review or a few lines

Choose **Ask Hodges** on a PR, file or commit review. For example: “I see how storage reports a timeout. Where does the editor use that result?” Hodges can use the review, its changes and the file context it received. It can't search the rest of the repository or run a test. Asking doesn't change the rating.

You can take the same conversation beyond the change. “How would retries work with RabbitMQ instead?” is a useful question even if the project doesn't use RabbitMQ. You can also ask “What makes an operation safe to retry?” without tying it to a file. Hodges can explain the trade-offs from general knowledge. If you ask how another service in your repository handles retries, it may need you to describe that service before it can give a specific answer.

For a question about the code itself, choose the review that has the evidence. Ask the **PR** how the editor and storage changes fit together. Ask the **file** what a particular error handler does. Ask the **commit** what the latest fix does differently from its parent. If the reply assumes the draft survives, ask “Which changed line supports that?” rather than asking for another verdict.

After you send a question, **Hodges is thinking** appears in a reply bubble. The answer takes its place as it arrives. If the model times out or hits a temporary problem, Hodges clears the unfinished text and [retries](review-order.md#how-long-will-hodges-wait). You don't need to resend your question. Only the completed reply is saved.

If you already know the spot, right-click a line in **Files**, or drag across several lines and right-click the selection. **Selecting text sends nothing.** Choosing **Explain these lines** sends the selection and nearby changes to the primary model, even if the file hasn't been reviewed. The reply cites **Before** or **After** line numbers so you can check it. If that conversation already has an explanation, Hodges opens it without another model call.

## Copy a message

To keep a question or answer for your own notes, use the copy icon beside the speaker's name. It copies only that message, including any Markdown or code blocks. For a live reply, the icon appears when the answer finishes.

## Return to a conversation

Choose **Conversations** in the PR toolbar to return to the last chat you opened for this PR. If that chat is no longer current, Hodges opens the most recent current one, if there is one. On the **Files** tab, an expanded file takes priority: chat follows that file and can reopen a discussion about selected lines. Switching files or reading a saved conversation doesn't send anything to the model.

Use the back arrow to browse other conversations. Selecting a file discussion also opens its file if it's still in the PR. If the file is gone, you can still read the transcript. The default name for the current PR chat is **Asking Hodges...**.

Choose **New conversation** after a reply to start typing straight away with the same review or selected lines but none of the earlier messages. The previous transcript is saved in **Conversation history** under its opening question. In the background, Hodges asks the model for a short title using that question and a brief excerpt of the first reply. If no title comes back, the opening question stays. Reading history doesn't generate another title.

**Current conversations** accept follow-ups. Archived chats and chats tied to earlier reviews are read-only. Only archived transcripts have a trash button: deleting one is permanent, but doesn't change your review or current chat. Choose **Conversations** again to close the panel. If a review is waiting or running for this PR, the button can close the panel but can't reopen it until the review finishes.

A follow-up sends your question, the saved review evidence and up to the last six question-and-answer pairs. If you need the model to consider an older detail, quote it in your question. [How long chats stay available](saved-work.md) depends on where you use Hodges.

For example, yesterday's answer may describe a line that cleared the draft. After a fix, use that conversation to remember the failure you were checking, then select the replacement lines to ask about today's behaviour. The old answer isn't evidence about the new code.

## Raise a point with the author

If you decide the author needs to hear a question, **Comment on PR** takes you to the change on the provider's website. Click the comment icon beside a line, or select several lines, right-click and choose **Comment on PR**. Press **Escape** to clear the selection.

GitHub highlights the selected range. If it spans removed and surviving lines, GitHub highlights the surviving lines; for a deletion alone it highlights the old lines. Azure DevOps opens the file and highlights the lines when it can match them. Otherwise, select the lines on the website. You write and post any comment there, under your own account. Hodges doesn't draft or send it, and doesn't need write access.

[Catch up after a push](updates.md) · [Guide contents](../../USERGUIDE.md)
