import {
  type ApiClient,
  needsFileConversationTitle,
  type ReviewChatResult,
} from "@workspace/core/contracts";
import { shallowRef } from "vue";
import { recordInterfaceError } from "../../app/interface-errors";

export function fileConversationTitles(api: ApiClient, repository: string) {
  const saved = shallowRef<{ subject: number | string }>();
  function leave(subject: number | string, thread: ReviewChatResult["thread"]) {
    if (!thread || !needsFileConversationTitle(thread)) return;
    const { id, updatedAt } = thread;
    void api
      .reviewChat(repository, subject, {
        action: "nameFile",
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
