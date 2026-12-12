import type { BatchProgress } from "@workspace/core/contracts";
import type { PullReviewState } from "./pull-reviews";

type ItemReviewPhase = "queued" | "running";
const activityList = new Intl.ListFormat("en", { type: "conjunction" });

export function groupStatus(groups: BatchProgress) {
  return `${groups.completed} of ${groups.total} ${groups.total === 1 ? "group" : "groups"} ready`;
}

export function reviewActivityLabel(
  pull: PullReviewState["phase"],
  file?: ItemReviewPhase,
  commit?: ItemReviewPhase,
  short = "PR",
  groups?: BatchProgress,
) {
  const actions: string[] = [];
  if (pull === "queued") actions.push(`waiting to start the ${short} review`);
  if (pull === "files" || file === "running") actions.push("reviewing files");
  else if (file === "queued") actions.push("waiting to review files");
  if (pull === "running")
    actions.push(
      groups
        ? `combining file reviews (${groupStatus(groups)})`
        : "generating an overview",
    );
  if (commit === "running") actions.push("reviewing a commit");
  else if (commit === "queued") actions.push("waiting to review a commit");
  if (pull === "description")
    actions.push(`checking the ${short} title and description`);
  if (actions.length) return `Hodges is ${activityList.format(actions)}…`;
}
