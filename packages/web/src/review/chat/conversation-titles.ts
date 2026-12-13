import {
  type ApiClient,
  needsConversationTitle,
  type ReviewChatResult,
} from "@workspace/core/contracts";
import { shallowRef } from "vue";
import { recordInterfaceError } from "../../app/interface-errors";

export function conversationTitles(api: ApiClient, repository: string) {
  const saved = shallowRef<{ subject: number | string }>();
  function leave(subject: number | string, thread: ReviewChatResult["thread"]) {
    if (!thread || !needsConversationTitle(thread)) return;
    const { id, updatedAt } = thread;
    void api
      .reviewChat(repository, subject, {
        action: "nameConversation",
        id,
        expectedUpdatedAt: updatedAt,
      })
      .then((result) => {
        if (result.namedId === id) saved.value = { subject };
      })
      .catch(recordInterfaceError);
  }
  return { leave, saved };
}
