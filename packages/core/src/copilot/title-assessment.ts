import { conversationTitleLimit, type ReviewChatTurn } from "../contracts/chat";
import { conversationTitlePrompt, pullDraftPrompt } from "../prompts/builder";
import { isPullDraft } from "../repository/create-pull";
import { ReviewFormatError } from "../review/reports/errors";
import { parseData } from "../review/reports/json";

export function conversationTitle(opening: ReviewChatTurn) {
  return {
    task: {
      ...conversationTitlePrompt,
      action: "titleConversation" as const,
      maxOutputTokens: 48,
      evidence: {
        question: opening.question,
        answerExcerpt: opening.answer.slice(0, 320),
      },
    },
    parse(content: string) {
      const title = content.trim();
      if (
        !title ||
        title.length > conversationTitleLimit ||
        /[\p{Cc}\p{Zl}\p{Zp}]/u.test(title)
      )
        throw new Error("The model returned an invalid conversation title.");
      return title;
    },
  };
}

export function pullDraft(overview: string) {
  return {
    task: {
      ...pullDraftPrompt,
      action: "draftPull" as const,
      maxOutputTokens: 320,
      evidence: { overview },
    },
    parse(content: string) {
      const draft = parseData(content);
      if (!isPullDraft(draft))
        throw new ReviewFormatError(
          "Return a one-line title of up to 100 characters and one to three plain-text bullets of up to 120 characters each.",
          "invalid-fields",
        );
      return { title: draft.title, bullets: draft.bullets };
    },
  };
}
