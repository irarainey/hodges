import type {
  FileComment,
  InlineComment,
} from "../../contracts/inline-comments";
import { isChangedFilePath } from "../changed-file-path";
import { isRecord } from "../context";
import type { AzureIterations } from "../revision";
import { positive } from "./posted";

function span(start: unknown, end: unknown) {
  const first =
    isRecord(start) && positive(start.line) ? start.line : undefined;
  const last = isRecord(end) && positive(end.line) ? end.line : undefined;
  if (first && last && last < first) return;
  return last ?? first;
}

type Position =
  | Pick<InlineComment, "path" | "side" | "line" | "earlierVersion">
  | Pick<
      Extract<FileComment, { side?: never }>,
      "path" | "unplaced" | "reported"
    >;

export interface AzureLocation {
  position: Position;
  trackingId?: number;
}

export function azureLocation(
  thread: Record<string, unknown>,
  iteration: number | undefined,
  history: AzureIterations,
): AzureLocation | undefined {
  const context = isRecord(thread.threadContext)
    ? thread.threadContext
    : undefined;
  const pull = isRecord(thread.pullRequestThreadContext)
    ? thread.pullRequestThreadContext
    : undefined;
  const tracking = isRecord(pull?.trackingCriteria)
    ? pull.trackingCriteria
    : undefined;
  const trackingId = positive(pull?.changeTrackingId)
    ? pull.changeTrackingId
    : undefined;
  const path = isChangedFilePath(context?.filePath)
    ? context.filePath
    : tracking?.origFilePath;
  if (!isChangedFilePath(path)) return;
  const right = span(context?.rightFileStart, context?.rightFileEnd);
  const left = span(context?.leftFileStart, context?.leftFileEnd);
  const wasLeft = span(tracking?.origLeftFileStart, tracking?.origLeftFileEnd);
  const wasRight = span(
    tracking?.origRightFileStart,
    tracking?.origRightFileEnd,
  );
  // Original spans belong to the creation comparison, not the tracked one.
  const original = !right && !left && !!(wasLeft || wasRight);
  const diff =
    !original &&
    (positive(tracking?.secondComparingIteration) ||
      positive(tracking?.firstComparingIteration))
      ? tracking
      : pull?.iterationContext;
  const first = isRecord(diff) ? diff.firstComparingIteration : undefined;
  const second = isRecord(diff) ? diff.secondComparingIteration : undefined;
  const after = original ? wasRight : right;
  const before = original ? wasLeft : left;
  const side = after && !(before && wasLeft && !wasRight) ? "new" : "old";
  const line = side === "new" ? after : before;
  if (!line) {
    const missing =
      !context ||
      context.leftFileStart ||
      context.leftFileEnd ||
      context.rightFileStart ||
      context.rightFileEnd ||
      (iteration && second !== iteration);
    return {
      position: missing ? { path, unplaced: true } : { path },
      trackingId,
    };
  }
  const sourcePath =
    original && isChangedFilePath(tracking?.origFilePath)
      ? tracking.origFilePath
      : path;
  // A Before line is still exact across pushes if both comparisons use
  // the same base commit. A comparison between pushes has a different left side.
  const base = iteration && history.get(iteration)?.base;
  const sameBase =
    iteration &&
    base &&
    positive(first) &&
    first === second &&
    first < iteration &&
    history.get(first)?.base === base;
  if (
    iteration &&
    (side === "new"
      ? second === iteration
      : (first === iteration && second === iteration) || sameBase)
  )
    return { position: { path: sourcePath, side, line }, trackingId };
  const version = side === "new" ? second : first;
  return {
    position: {
      path: sourcePath,
      unplaced: true,
      reported: {
        side,
        line,
        ...(positive(version) && { iteration: version }),
      },
    },
    trackingId,
  };
}
