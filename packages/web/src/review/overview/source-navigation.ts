import type { PullReport } from "@workspace/core/contracts";
import {
  computed,
  type InjectionKey,
  inject,
  nextTick,
  provide,
  type Ref,
  ref,
  watch,
} from "vue";
import { webActivity } from "../../api/activity";

interface SourceNavigationOptions {
  identity: () => string | number | undefined;
  revision: () => string | undefined;
  report: () => Pick<PullReport, "sources"> | undefined;
  files: () => readonly { path: string }[];
  describe: (path: string) => string | undefined;
  tab: Ref<string>;
  selected: Ref<string | undefined>;
}

export const overviewSourceNavigation: InjectionKey<
  ReturnType<typeof createOverviewSourceNavigation>
> = Symbol("overview source navigation");

export function createOverviewSourceNavigation(
  options: SourceNavigationOptions,
) {
  const origin = ref<{ file: string; index: number; pendingFocus: boolean }>();
  const returnSection = ref<number>();
  const revealAll = ref(false);
  const active = computed(() => origin.value !== undefined);
  const listed = computed(
    () => new Set(options.files().map(({ path }) => path)),
  );
  function unavailable(revision: string, file?: string) {
    if (!options.revision())
      return "Sources can be opened once the reviewed comparison is available.";
    if (revision !== options.revision())
      return "These sources belong to an earlier comparison. Review the current changes to update them.";
    if (file && !listed.value.has(file))
      return "This source is not in the displayed file list.";
  }
  async function open(file: string, index: number, revision: string) {
    const finish = webActivity("openOverviewSource");
    const sources = options.report()?.sources;
    if (
      unavailable(revision, file) ||
      sources?.revision !== revision ||
      !sources.sections[index]?.paths.includes(file)
    ) {
      finish("denied");
      return;
    }
    origin.value = { file, index, pendingFocus: true };
    revealAll.value = true;
    options.selected.value = file;
    options.tab.value = "files";
    await nextTick();
    if (origin.value?.file !== file || options.revision() !== revision) {
      finish("cancelled");
      return;
    }
    finish("completed");
  }
  function takeSourceFocus(path: string) {
    if (!origin.value?.pendingFocus || origin.value.file !== path) return false;
    origin.value.pendingFocus = false;
    return true;
  }
  function back() {
    const finish = webActivity("returnToOverview");
    returnSection.value = origin.value?.index;
    options.tab.value = "overview";
    finish("completed");
  }
  function clearSource() {
    origin.value = undefined;
    revealAll.value = false;
  }
  watch(
    options.selected,
    (file) => {
      if (file !== origin.value?.file) origin.value = undefined;
    },
    { flush: "sync" },
  );
  watch(
    options.tab,
    (tab) => {
      if (tab === "overview" && origin.value)
        options.selected.value = undefined;
      if (tab !== "files") clearSource();
      if (tab !== "overview") returnSection.value = undefined;
    },
    { flush: "sync" },
  );
  watch(
    [options.identity, options.revision, () => options.report()?.sources],
    () => {
      clearSource();
      returnSection.value = undefined;
    },
    { flush: "sync" },
  );
  return {
    active,
    returnSection,
    revealAll,
    unavailable,
    open,
    takeSourceFocus,
    back,
    describe: options.describe,
  };
}

export function useOverviewSourceNavigation(options: SourceNavigationOptions) {
  const navigation = createOverviewSourceNavigation(options);
  provide(overviewSourceNavigation, navigation);
  return navigation;
}

export function useOverviewSources() {
  return inject(overviewSourceNavigation, undefined);
}
