import type { BatchProgress } from "@workspace/core/contracts";
import type { PullReviewState, ReviewCount } from "./pull-reviews";

type ItemReviewPhase = "queued" | "running";
const activityList = new Intl.ListFormat("en", { type: "conjunction" });

export function compactReviewActivity(
  phase?: PullReviewState["phase"],
  file?: ItemReviewPhase,
  commit?: ItemReviewPhase,
) {
  switch (phase) {
    case "queued":
      return "Review queued";
    case "files":
      return "Reviewing files";
    case "running":
      return "Generating overview";
    case "description":
      return "Checking description";
  }
  if (commit)
    return commit === "queued" ? "Commit review queued" : "Reviewing commit";
  if (file) return file === "queued" ? "File review queued" : "Reviewing files";
}

function groupStatus(groups: BatchProgress) {
  return `${groups.completed} of ${groups.total} ${groups.total === 1 ? "group" : "groups"} ready`;
}

function fileWork({ checked, total, reviewed = 0, reused = 0 }: ReviewCount) {
  const skipped = checked - reviewed - reused;
  return `${checked} of ${total} ${total === 1 ? "file" : "files"} checked: ${reused} reused, ${reviewed} newly reviewed${skipped ? `, ${skipped} not reviewed` : ""}`;
}

export function pullActivity(
  state: PullReviewState | undefined,
  short: string,
) {
  if (!state?.phase) return;
  const groups = state.overviewGroups && groupStatus(state.overviewGroups);
  const work = state.fileCount && fileWork(state.fileCount);
  const details = [groups, work].filter(Boolean).join("; ");
  const suffix = details ? ` (${details})` : "";
  switch (state.phase) {
    case "queued":
      return `waiting to start the ${short} review`;
    case "files":
      return `updating the ${short} overview${suffix}`;
    case "description":
      return `checking the ${short} title and description`;
    case "running": {
      if (state.writingSince !== undefined)
        return `writing the final ${short} overview${suffix}`;
      if (state.overviewGroups) {
        return state.overviewGroups.completed === state.overviewGroups.total
          ? `preparing the final ${short} overview${suffix}`
          : `combining file reviews${suffix}`;
      }
      return `preparing the ${short} overview${suffix}`;
    }
  }
}

export function reviewActivityLabel(
  state?: PullReviewState,
  file?: ItemReviewPhase,
  commit?: ItemReviewPhase,
  short = "PR",
) {
  const actions: string[] = [];
  const pull = pullActivity(state, short);
  if (pull && state?.phase !== "description") actions.push(pull);
  if (state?.phase !== "files") {
    if (file === "running") actions.push("reviewing files");
    else if (file === "queued") actions.push("waiting to review files");
  }
  if (commit === "running") actions.push("reviewing a commit");
  else if (commit === "queued") actions.push("waiting to review a commit");
  if (pull && state?.phase === "description") actions.push(pull);
  if (actions.length) return `Hodges is ${activityList.format(actions)}…`;
}
