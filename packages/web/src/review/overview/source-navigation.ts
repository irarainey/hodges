import {
  type OverviewSources,
  type OverviewStep,
  type PullReport,
  sourceExcerpt,
  sourceRange,
} from "@workspace/core/contracts";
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
import { changedFileCategory } from "../files/file-list";

type Section = OverviewSources["sections"][number];
type SourceItem = Partial<OverviewStep> & { path: string };
interface SourceTarget {
  position: number;
  heading?: string;
  action?:
    | "followOverviewChange"
    | "previousOverviewSource"
    | "nextOverviewSource";
}

export function sourceItems(section: Section): SourceItem[] {
  const steps = section.steps ?? [];
  const covered = new Set(steps.map(({ path }) => path));
  const implementation: SourceItem[] = [];
  const tests: SourceItem[] = [];
  const supporting: SourceItem[] = [];
  function add(item: SourceItem) {
    const category = changedFileCategory(item.path);
    if (category === "code" || category === "configuration")
      implementation.push(item);
    else if (category === "tests") tests.push(item);
    else supporting.push(item);
  }
  for (const step of steps) add(step);
  for (const path of section.paths) {
    if (!covered.has(path)) add({ path });
  }
  return [...implementation, ...tests, ...supporting];
}

export function rangeLabel(header?: string, line?: string) {
  const range = header && sourceRange(header, line);
  if (!range) return;
  return `${range.side} ${range.start}${range.start === range.end ? "" : `–${range.end}`}`;
}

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
  const origin = ref<{
    file: string;
    index: number;
    position: number;
    heading?: string;
    pendingFocus: boolean;
  }>();
  const returnSection = ref<number>();
  const revealAll = ref(false);
  const active = computed(() => origin.value !== undefined);
  const listed = computed(
    () => new Set(options.files().map(({ path }) => path)),
  );
  function describe(path: string) {
    return sourceExcerpt(options.describe(path));
  }
  function unavailable(revision: string, file?: string) {
    if (!options.revision())
      return "Sources can be opened once the reviewed comparison is available.";
    if (revision !== options.revision())
      return "These sources belong to an earlier comparison. Review the current changes to update them.";
    if (file && !listed.value.has(file))
      return "This source is not in the displayed file list.";
  }
  const current = computed(() => {
    const start = origin.value;
    const sources = options.report()?.sources;
    const section = start && sources?.sections[start.index];
    if (!start || !sources || !section) return;
    const items = sourceItems(section);
    const available = items
      .map((item, position) => ({ ...item, position }))
      .filter((item) => !unavailable(sources.revision, item.path));
    const offset = available.findIndex(
      (item) => item.position === start.position,
    );
    const item = available[offset];
    if (!item || (available.length === 1 && !item.label)) return;
    return {
      ...item,
      label: item.label ?? describe(item.path),
      heading: start.heading,
      offset,
      total: available.length,
      previous: available[offset - 1],
      next: available[offset + 1],
    };
  });
  async function open(
    file: string,
    index: number,
    revision: string,
    target?: SourceTarget,
  ) {
    const finish = webActivity(target?.action ?? "openOverviewSource");
    const sources = options.report()?.sources;
    const section = sources?.sections[index];
    const items = section ? sourceItems(section) : [];
    const step =
      target?.position ?? items.findIndex((item) => item.path === file);
    if (
      unavailable(revision, file) ||
      sources?.revision !== revision ||
      !section?.paths.includes(file) ||
      items[step]?.path !== file
    ) {
      finish("denied");
      return;
    }
    origin.value = {
      file,
      index,
      position: step,
      heading: target?.heading,
      pendingFocus: true,
    };
    const request = origin.value;
    revealAll.value = true;
    options.selected.value = file;
    options.tab.value = "files";
    await nextTick();
    if (origin.value !== request || options.revision() !== revision) {
      finish("cancelled");
      return;
    }
    finish("completed");
  }
  function move(direction: "previous" | "next") {
    const target = current.value?.[direction];
    const revision = options.report()?.sources?.revision;
    if (!target || !revision || !origin.value) return;
    return open(target.path, origin.value.index, revision, {
      position: target.position,
      heading: origin.value.heading,
      action:
        direction === "next" ? "nextOverviewSource" : "previousOverviewSource",
    });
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
    current,
    move,
    returnSection,
    revealAll,
    unavailable,
    open,
    takeSourceFocus,
    back,
    describe,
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
