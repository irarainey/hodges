# Ask Hodges about a change

If an explanation skips the step you're trying to understand, you don't have to ask for a whole new review. Start with the smallest question you can check against the code.

## Ask about a review or a few lines

Choose **Ask Hodges** on the **Overview** to ask how changes fit together, or on a **file review** for a question about one path: “I see how storage reports a timeout. Where does the editor use that result?” Asking doesn't change the rating.

On a PR or MR, you can also ask about the current review of the [commit marked **HEAD**](updates.md#inspect-a-commit). Conversations about earlier commits are read-only.

You can switch to a general engineering question, such as “When should I retry a timed-out save?” Hodges can explain alternatives, but it can't search the rest of the repository or run a test. For claims about this project, check the [evidence it received](first-review.md#what-a-review-shares).

Branch chats use the comparison with the [branch review target](preferences.md#repos). If the target or either tip changes, an earlier conversation stays readable while Hodges can still verify its original evidence. Start a conversation on the new comparison for follow-ups.

After you send a question, **Hodges is thinking** appears in a reply bubble. The answer takes its place as it arrives. If the model times out or hits a temporary problem, Hodges clears the unfinished text and [retries](review-order.md#how-long-will-hodges-wait). You don't need to resend your question. Only the completed reply is saved.

If you already know the spot, right-click a line in **Files**, or drag across several lines and right-click the selection. **Selecting text sends nothing.** Choosing **Explain these lines** sends the selection and nearby changes to the primary model, even if the file hasn't been reviewed. The reply cites **Before** or **After** line numbers so you can check it. If that conversation already has an explanation, Hodges opens it without another model call.

## Copy a message

To keep a question or answer for your own notes, use the copy icon beside the speaker's name. It copies only that message, including any Markdown or code blocks. For a live reply, the icon appears when the answer finishes.

## Return to a conversation

**Conversations** opens the chat list for this branch or request, even if a file is expanded. Reading an earlier exchange doesn't call the model. To read what people posted on a PR, see [Read user comments](first-review.md#read-user-comments) instead.

Use the back arrow to browse other conversations. Selecting a file discussion also opens its file if it's still in the PR. If the file is gone, you can still read the transcript. The default name for the current PR chat is **Asking Hodges...**.

When you leave a PR or branch overview chat, a file chat, or a selected-lines chat after a reply, Hodges asks the model for a short title in the background. It uses the opening question and a brief excerpt of the first answer. You can keep working; the original label stays visible if naming fails.

Choose **New conversation** after a reply to start typing straight away with the same review or selected lines but none of the earlier messages. The previous transcript keeps its title in **Conversation history**. If it has no title yet, Hodges uses the opening question until a short title is ready. Reading an archive doesn't generate another title.

**Current conversations** accept follow-ups. Opening a file can confirm that its saved review still matches the source commit and diff. You can then **Ask Hodges** about it even if your review settings have changed. If the evidence no longer matches, **View saved chat** lets you read the old exchange; choose **Review again** on the file to ask about the current change.

Every chat in **Conversation history** has a trash button. **Archived** means a copy saved when you chose **New conversation**; **Earlier review** means the chat belongs to a review that is no longer current. Deleting either permanently removes its messages from Hodges, not the review or any other conversation. Current chats have no trash button. Choose **Conversations** again to close the panel. While a review is queued or running for this branch or request, the toolbar hides **Conversations**. You can still close an open panel with its **Close conversations** button.

A follow-up sends your question, the saved review evidence and up to the last six question-and-answer pairs. If you need the model to consider an older detail, quote it in your question. [How long chats stay available](saved-work.md) depends on where you use Hodges.

For example, yesterday's answer may describe a line that cleared the draft. After a fix, use that conversation to remember the failure you were checking, then select the replacement lines to ask about today's behaviour. The old answer isn't evidence about the new code.

## Raise a point with the author

This shortcut is only available on a PR or MR. Click the comment icon beside a line, or select several lines, right-click and choose **Comment on PR** (**Comment on MR** on GitLab). Press **Escape** to clear a selection. The shortcut opens the provider's website:

- **GitHub** highlights the selected range. For a mix of removed and surviving lines, it highlights the surviving lines. For a deletion alone, it highlights the old lines.
- **GitLab** opens **Changes** at the first selected line. Select the rest of the range there if you need it.
- **Azure DevOps** opens the file and highlights the lines when it can match them. Otherwise, select the lines on the website.

You write and post the comment under your own account. Hodges doesn't draft or send it.

[Catch up after a push](updates.md) · [Guide contents](../../USERGUIDE.md)
