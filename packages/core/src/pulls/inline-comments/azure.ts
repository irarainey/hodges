import {
  type FileComment,
  isFileComment,
  type PullComment,
} from "../../contracts/inline-comments";
import {
  recordCommentCount,
  recordHandledException,
} from "../../observability/host-diagnostics";
import { RepositoryError } from "../../repository/errors";
import { isRecord, type PullContext } from "../context";
import type { AzureIterations } from "../revision";
import { azureLineMapping, iterationChanges } from "./azure-line-mapping";
import { type AzureLocation, azureLocation } from "./azure-position";
import { commentPages } from "./pages";
import { azureThreadComments, positive } from "./posted";

type Thread = AzureLocation & { ids: string[] };

function betterLocation(previous: AzureLocation, next: AzureLocation) {
  if ("side" in previous.position) return false;
  if (
    previous.trackingId &&
    next.trackingId &&
    previous.trackingId !== next.trackingId
  )
    return false;
  if ("side" in next.position) return true;
  const reported = next.position.reported;
  return (
    reported &&
    (!previous.position.reported ||
      (!previous.position.reported.iteration && reported.iteration))
  );
}

export async function azureFileComments(
  ctx: PullContext,
  signal: AbortSignal,
  url: URL,
  iteration: number | undefined,
  history: AzureIterations,
  display: boolean,
) {
  const threads = new Map<
    number,
    { location?: AzureLocation; ids: string[] }
  >();
  const { collect, result } = commentPages<PullComment>(ctx, signal);
  function* project(rows: unknown[], positionsOnly = false) {
    for (const row of rows) {
      if (!isRecord(row) || !positive(row.id) || row.isDeleted) continue;
      const location = azureLocation(row, iteration, history);
      if (!location && !isRecord(row.pullRequestThreadContext)) continue;
      let thread = threads.get(row.id);
      if (!thread && !positionsOnly) {
        thread = { location, ids: [] };
        threads.set(row.id, thread);
      } else if (thread && location) {
        if (!thread.location) thread.location = location;
        else if (betterLocation(thread.location, location)) {
          thread.location.position = location.position;
          thread.location.trackingId ??= location.trackingId;
        }
      }
      if (!thread || positionsOnly) continue;
      for (const posted of azureThreadComments(row)) {
        if (!result.has(posted.id)) thread.ids.push(posted.id);
        yield posted;
      }
    }
  }
  url.searchParams.set("api-version", "7.1");
  if (iteration) {
    url.searchParams.set("$iteration", String(iteration));
    url.searchParams.set("$baseIteration", String(iteration));
  }
  await collect(url, project);
  const pending = () =>
    [...threads.values()].filter(
      ({ location, ids }) =>
        ids.length && (!location || !("side" in location.position)),
    );
  if (display && iteration && (!result.size || pending().length)) {
    // Request right-side tracking independently, then the original threads
    // if tracking still returned no span. Never replace posted text on retry.
    for (const original of [false, true]) {
      url.searchParams.delete("continuationToken");
      url.searchParams.delete("$baseIteration");
      if (original) url.searchParams.delete("$iteration");
      const positionsOnly = result.size > 0;
      try {
        await collect(url, (rows) => project(rows, positionsOnly));
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof RepositoryError) || !positionsOnly) throw error;
        recordHandledException("pull-metadata", error);
      }
      if (
        result.size &&
        !pending().some(
          ({ location }) =>
            !location ||
            (!("side" in location.position) &&
              !location.position.reported?.iteration),
        )
      )
        break;
    }
  }
  const located = [...threads.values()].flatMap(({ location, ids }) =>
    location && ids.length ? [{ ...location, ids }] : [],
  );
  if (display) await restoreLines(ctx, signal, iteration, history, located);
  // Apply the best location once per thread, including replies missing from
  // the second response. Never combine old and current coordinates.
  const comments: FileComment[] = [];
  for (const { ids, position } of located) {
    for (const id of ids) {
      const located = { ...result.get(id), ...position };
      if (isFileComment(located)) comments.push(located);
    }
  }
  return comments;
}

async function restoreLines(
  ctx: PullContext,
  signal: AbortSignal,
  iteration: number | undefined,
  history: AzureIterations,
  threads: Thread[],
) {
  const earlier = new Map<number, Thread[]>();
  const counts = { noSpan: 0, noIteration: 0, otherComparison: 0 };
  for (const thread of threads) {
    const { position, ids } = thread;
    if ("side" in position || !position.unplaced || !ids.length) continue;
    const reported = position.reported;
    if (!reported) counts.noSpan += ids.length;
    else if (!reported.iteration) counts.noIteration += ids.length;
    else if (
      iteration &&
      reported.side === "new" &&
      reported.iteration < iteration &&
      history.has(reported.iteration)
    ) {
      const group = earlier.get(reported.iteration) ?? [];
      group.push(thread);
      earlier.set(reported.iteration, group);
    } else counts.otherComparison += ids.length;
  }
  recordCommentCount("azureMissingSpan", counts.noSpan);
  recordCommentCount("azureMissingIteration", counts.noIteration);
  recordCommentCount("azureOtherComparison", counts.otherComparison);
  if (!iteration || !earlier.size) return;
  const head = history.get(iteration)?.head;
  if (!head) return;
  const lineMapping = azureLineMapping(ctx, signal, head);
  let restored = 0;
  for (const [previous, group] of [...earlier].slice(0, 4)) {
    signal.throwIfAborted();
    const before = history.get(previous)?.head;
    if (!before) continue;
    let data: unknown;
    try {
      ({ data } = await ctx.read(`/iterations/${iteration}/changes`, {
        $compareTo: String(previous),
        $top: "2000",
        $skip: "0",
      }));
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof RepositoryError)) throw error;
      recordHandledException("pull-metadata", error);
      continue;
    }
    if (
      !isRecord(data) ||
      data.nextSkip ||
      data.nextTop ||
      !Array.isArray(data.changeEntries) ||
      data.changeEntries.length >= 2000
    )
      continue;
    const lookup = iterationChanges(data.changeEntries);
    if (!lookup) continue;
    for (const thread of group) {
      const { position, trackingId } = thread;
      if ("side" in position || !position.reported) continue;
      const edit = lookup(position.path, trackingId);
      if (edit === "unknown") continue;
      const line = position.reported.line;
      const mapped =
        edit === "unchanged"
          ? { line, revised: false }
          : await lineMapping(before, edit, line);
      if (edit !== "unchanged") {
        position.path = edit.after;
        // Without a tracking ID, only follow a replacement on the same
        // unambiguous path. Never infer a rewritten line across a rename.
        if (mapped?.revised && !trackingId && edit.before !== edit.after)
          continue;
      }
      if (!mapped) continue;
      thread.position = {
        path: position.path,
        side: "new",
        line: mapped.line,
        ...(mapped.revised && { earlierVersion: true }),
      };
      restored += thread.ids.length;
    }
  }
  recordCommentCount("azureRestoredLines", restored);
}
