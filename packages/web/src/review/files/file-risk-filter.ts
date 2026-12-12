import type { FileRiskFilter } from "@workspace/core/workspace-preferences";
import { computed, shallowReactive } from "vue";
import { webActivity } from "../../api/activity";
import { useWorkspaceProfile } from "../../preferences/workspace-profile";

export function useFileRiskFilter(
  repository: string,
  selected: () => number | undefined,
) {
  const profile = useWorkspaceProfile();
  const pending = shallowReactive(new Set<number>());
  const errors = shallowReactive(new Map<number, string>());
  const selection = computed(
    () =>
      profile.settings.fileRiskFilters.find(
        ({ url, number }) => url === repository && number === selected(),
      )?.filter ?? "all",
  );
  async function save(filter: FileRiskFilter) {
    const number = selected();
    if (
      number === undefined ||
      pending.has(number) ||
      filter === selection.value
    )
      return;
    const finish = webActivity("filterFilesByRisk");
    pending.add(number);
    errors.delete(number);
    try {
      await profile.update({
        fileRiskFilter: { url: repository, number, filter },
      });
      finish("completed");
    } catch (cause) {
      errors.set(
        number,
        cause instanceof Error
          ? cause.message
          : "Could not save the file risk filter. Try again.",
      );
      finish("failed", undefined, cause);
    } finally {
      pending.delete(number);
    }
  }
  return {
    selection,
    save,
    disabled: computed(() => !profile.ready || pending.has(selected() ?? 0)),
    error: computed(() => errors.get(selected() ?? 0)),
  };
}
