import type { PullTitleEvidence } from "../branches/pull-title";
import { conversationTitleLimit, type ReviewChatTurn } from "../contracts/chat";
import { isSuggestedPullTitle } from "../repository/create-pull";
import { conversationTitlePrompt, pullTitlePrompt } from "./prompts";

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

export function pullTitle(evidence: PullTitleEvidence) {
  return {
    task: {
      ...pullTitlePrompt,
      action: "titlePull" as const,
      maxOutputTokens: 80,
      evidence,
    },
    parse(content: string) {
      const title = content.trim();
      if (!isSuggestedPullTitle(title))
        throw new Error("The model returned an invalid request title.");
      return title;
    },
  };
}
