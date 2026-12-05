import type { FileChange } from "@workspace/core/file-change";
import { StaleFileDiffError } from "@workspace/core/repositories";

// Desktop accepts one preview read at a time. Queue explicit reads, but never
// make one wait for an unrelated speculative download to finish.
export function createFilePreviews(
  load: (path: string, signal: AbortSignal) => Promise<FileChange>,
  lifetime: AbortSignal,
  revision?: string,
) {
  const cached = new Map<string, FileChange>();
  let generation = 0;
  const pending = new Map<
    string,
    { controller: AbortController; result: Promise<FileChange> }
  >();
  let background: { path: string; controller: AbortController } | undefined;
  let tail = Promise.resolve();
  let window: string[] = [];
  let remaining: string[] = [];

  function warmNext() {
    if (pending.size || lifetime.aborted) return;
    while (remaining.length) {
      const path = remaining.shift();
      if (path !== undefined && !cached.has(path)) {
        void read(path, true);
        break;
      }
    }
  }

  function read(path: string, speculative = false): Promise<FileChange> {
    if (lifetime.aborted) return Promise.reject(lifetime.reason);
    const hit = cached.get(path);
    if (hit) {
      cached.delete(path);
      cached.set(path, hit);
      return Promise.resolve(hit);
    }
    if (!speculative && background) {
      if (background.path !== path) {
        background.controller.abort();
        if (
          window.includes(background.path) &&
          !remaining.includes(background.path)
        )
          remaining.unshift(background.path);
      }
      background = undefined;
    }
    const existing = pending.get(path);
    if (existing && !existing.controller.signal.aborted) return existing.result;

    const controller = new AbortController();
    const signal = AbortSignal.any([lifetime, controller.signal]);
    const reading = generation;
    if (speculative) background = { path, controller };
    const result = tail
      .then(async () => {
        signal.throwIfAborted();
        const change = await load(path, signal);
        signal.throwIfAborted();
        if (
          change.kind === "patch" &&
          (change.extra !== undefined ||
            change.displayComplete !== undefined) &&
          (!change.partial ||
            typeof change.extra !== "string" ||
            !change.extra.length ||
            typeof change.displayComplete !== "boolean")
        )
          throw new Error("The host returned an invalid extended diff.");
        if (revision !== undefined && change.revision !== revision)
          throw new StaleFileDiffError(
            "The revision changed. Refresh the details to see this diff.",
          );
        if (reading !== generation) return change;
        cached.set(path, change);
        const oldest = cached.keys().next().value;
        if (cached.size > 8 && oldest !== undefined) cached.delete(oldest);
        return change;
      })
      .finally(() => {
        if (pending.get(path)?.controller === controller) pending.delete(path);
        if (background?.controller === controller) background = undefined;
      });
    pending.set(path, { controller, result });
    tail = result.then(warmNext, () => {
      // Stop speculation on a provider failure; opening the file retries it
      // normally and surfaces the provider's error if it still fails.
      if (speculative && !signal.aborted) remaining = [];
      warmNext();
    });
    return result;
  }

  return {
    preview: (path: string) => read(path),
    forget: (path: string) => cached.delete(path),
    clear() {
      generation++;
      cached.clear();
      pending.clear();
      window = [];
      remaining = [];
      background?.controller.abort();
    },
    preload(paths: string[]) {
      if (!revision || lifetime.aborted) return;
      const next = paths.slice(0, 3);
      if (
        next.length === window.length &&
        next.every((path, i) => window[i] === path)
      )
        return;
      window = next;
      remaining = [...window];
      if (background && !window.includes(background.path))
        background.controller.abort();
      warmNext();
    },
  };
}
