import { failureOutcome } from "@workspace/core/activity-log";
import type { Walkthrough } from "@workspace/core/contracts";
import { anchoredDiffExcerpt } from "@workspace/core/diff-lines";
import type { FileChange } from "@workspace/core/file-change";
import { sourceLineUrl } from "@workspace/core/repositories";
import { onScopeDispose, shallowRef } from "vue";
import { webPullActivity } from "../../api/activity";

type View =
  | { kind: "loading" | "source" }
  | { kind: "diff"; rows: NonNullable<ReturnType<typeof anchoredDiffExcerpt>> }
  | { kind: "outside"; href: string }
  | { kind: "error"; message: string };

export function useWalkthroughStep(props: {
  walkthrough: Walkthrough;
  repository: string;
  number: number;
  preview: (path: string) => Promise<FileChange>;
}) {
  const index = shallowRef<number>();
  const view = shallowRef<View>();
  let pending: { finish: ReturnType<typeof webPullActivity> } | undefined;
  function reset() {
    pending?.finish("cancelled");
    pending = undefined;
    index.value = undefined;
    view.value = undefined;
  }
  onScopeDispose(reset);
  async function select(i: number) {
    const step = props.walkthrough.steps[i];
    if (!step) return;
    reset();
    index.value = i;
    const finish = webPullActivity(
      "inspectWalkthroughStep",
      props.repository,
      props.number,
    );
    const request = { finish };
    pending = request;
    view.value = { kind: "loading" };
    try {
      if (step.side === "source" || step.side === "unchanged")
        view.value = { kind: "source" };
      else {
        const change = await props.preview(step.path);
        if (pending !== request) return;
        if (
          change.revision !== props.walkthrough.revision ||
          change.path !== step.path
        )
          throw new Error(
            "The comparison has changed. Refresh the PR before following this walkthrough.",
          );
        if (change.kind === "unavailable") throw new Error(change.reason);
        const rows = anchoredDiffExcerpt(
          change.patch + (change.extra ?? ""),
          step.side,
          step.line,
        );
        if (rows) view.value = { kind: "diff", rows };
        else {
          const before = step.side === "before";
          const commit = before
            ? change.commits?.before
            : props.walkthrough.head;
          const href =
            change.partial &&
            commit &&
            sourceLineUrl(
              props.repository,
              commit,
              (before && change.previousPath) || step.path,
              step.line,
            );
          if (!href)
            throw new Error(
              "The anchored line is not in this diff. Open the file on the repository website to inspect the reviewed comparison.",
            );
          view.value = { kind: "outside", href };
        }
      }
      finish("completed");
    } catch (error) {
      if (pending !== request) return;
      view.value = {
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not load these reviewed lines.",
      };
      finish(failureOutcome(error), undefined, error);
    } finally {
      if (pending === request) pending = undefined;
    }
  }
  return { index, view, select, reset };
}
