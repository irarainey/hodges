import type { LineChatSelection } from "@workspace/core/contracts";
import type { DiffLineRange } from "@workspace/core/repositories";
import { excludedFileCategory } from "@workspace/core/risk";
import type { SelectedRows } from "./comment-drag";
import type { DisplayPatch } from "./display-change";

export function lineDiscussion(
  change: DisplayPatch,
  revision: string | undefined,
  branch: boolean,
) {
  const { path, fingerprint } = change;
  if (
    !revision ||
    !fingerprint ||
    (branch && change.partial) ||
    excludedFileCategory(path)
  )
    return;
  return (location: DiffLineRange, rows?: SelectedRows): LineChatSelection => ({
    path,
    fingerprint,
    revision,
    ...(rows
      ? ({ side: "unified", start: rows.first, end: rows.last } as const)
      : location),
  });
}
