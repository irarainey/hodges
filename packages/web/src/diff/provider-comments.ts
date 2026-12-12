import {
  type ApiClient,
  type FileComment,
  type InlineComment,
  isInlineCommentRevision,
} from "@workspace/core/contracts";
import type { sourceDiffLines } from "@workspace/core/diff-lines";
import type { FileSummary } from "@workspace/core/pull-details";
import { parsePullRequestUrl } from "@workspace/core/repositories";
import { computed, ref, shallowRef, watch } from "vue";

// Keep discussion in the visible pane, never on a FileChange or FileReport.
export function useProviderComments(
  api: Pick<ApiClient, "getInlineComments">,
  visiblePull: () => string | undefined,
  revision: () => string | undefined,
  commentCount: () => number | undefined,
) {
  const noComments = computed(() => commentCount() === 0);
  return useCommentRead<FileComment>(() => {
    const url = visiblePull();
    if (!url || noComments.value) return;
    const pull = parsePullRequestUrl(url);
    const comparison = revision();
    return (signal) => {
      if (!pull) throw new Error("This isn't a pull or merge request URL.");
      if (!isInlineCommentRevision(comparison))
        throw new Error(
          "The provider hasn't identified both sides of this diff.",
        );
      return api.getInlineComments(
        pull.repository,
        pull.number,
        comparison,
        signal,
      );
    };
  }, commentCount);
}

export function useCommentRead<T>(
  reader: () => ((signal: AbortSignal) => Promise<T[]>) | undefined,
  commentCount: () => number | undefined,
  version: () => string | undefined = () => undefined,
) {
  const comments = shallowRef<T[]>([]);
  const loading = ref(false);
  const error = ref("");
  const retry = ref(0);
  const request = computed(reader);
  let total: number | undefined;
  let stamp: string | undefined;
  watch(
    [request, commentCount, version],
    ([load, count, current], [previous]) => {
      if (load !== previous) {
        total = count;
        stamp = current;
        return;
      }
      // The first known count or version describes this read, not an update.
      if (
        (count !== undefined && total !== undefined && count !== total) ||
        (current !== undefined && stamp !== undefined && current !== stamp)
      )
        retry.value++;
      total = count ?? total;
      stamp = current ?? stamp;
    },
    { immediate: true },
  );
  watch(
    [request, retry],
    async ([load], [previous], cleanup) => {
      if (load !== previous) comments.value = [];
      error.value = "";
      loading.value = false;
      if (!load) return;
      const controller = new AbortController();
      cleanup(() => controller.abort());
      loading.value = true;
      try {
        const result = await load(controller.signal);
        if (!controller.signal.aborted) comments.value = result;
      } catch (cause) {
        if (!controller.signal.aborted) {
          comments.value = [];
          error.value =
            cause instanceof Error
              ? cause.message
              : "Could not load user comments.";
        }
      } finally {
        if (!controller.signal.aborted) loading.value = false;
      }
    },
    { immediate: true },
  );
  return { comments, error, loading, reload: () => retry.value++ };
}

export function commentsByFile(files: FileSummary[], comments: FileComment[]) {
  const result = new Map<string, FileComment[]>();
  const current = new Set(files.map((file) => file.path));
  const renamed = new Map(
    files.flatMap((file) =>
      file.previousPath ? [[file.previousPath, file.path] as const] : [],
    ),
  );
  for (const comment of comments) {
    const path = current.has(comment.path)
      ? comment.path
      : comment.side === "old"
        ? renamed.get(comment.path)
        : undefined;
    if (!path) continue;
    const items = result.get(path);
    if (items) items.push(comment);
    else result.set(path, [comment]);
  }
  return result;
}

export function locateComments(
  coordinates: ReturnType<typeof sourceDiffLines>,
  comments: InlineComment[],
) {
  const rows = new Map<number, InlineComment[]>();
  const hunks = new Map<number, InlineComment[]>();
  const outside: InlineComment[] = [];
  if (comments.length) {
    const old = new Map<number, { row: number; hunk: number }>();
    const updated = new Map<number, { row: number; hunk: number }>();
    for (const [row, { before, after, hunk }] of coordinates) {
      if (before !== undefined) old.set(before, { row, hunk });
      if (after !== undefined) updated.set(after, { row, hunk });
    }
    for (const comment of comments) {
      const at = (comment.side === "old" ? old : updated).get(comment.line);
      if (!at) {
        outside.push(comment);
        continue;
      }
      for (const [map, key] of [
        [rows, at.row],
        [hunks, at.hunk],
      ] as const) {
        const list = map.get(key);
        if (list) list.push(comment);
        else map.set(key, [comment]);
      }
    }
  }
  return { rows, hunks, outside };
}
