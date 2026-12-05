import { isRecord } from "./context";

export function commitTime(commit: unknown) {
  if (!isRecord(commit)) return;
  for (const actor of [commit.committer, commit.author]) {
    if (!isRecord(actor) || typeof actor.date !== "string") continue;
    const time = Date.parse(actor.date);
    if (Number.isFinite(time)) return time;
  }
}
