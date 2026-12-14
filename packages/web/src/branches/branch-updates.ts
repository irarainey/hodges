import type { BranchComparison } from "@workspace/core/contracts";
import { shallowReactive } from "vue";

export interface Tracked {
  head?: string;
  unreviewedPush?: boolean;
  // An unloaded change needs no further comparison until opened. A pending
  // change still needs to complete (or retry) the refresh that discovered it.
  change?: "unloaded" | "pending";
  request?: AbortController;
  error?: string;
}

// Keep the last confirmed head even when there is no open pane or review.
export function createBranchUpdates(options: {
  available: () => boolean;
  reading: (name: string) => boolean;
  head: (name: string, signal: AbortSignal) => Promise<string>;
  invalidate: (name: string) => void;
  refreshComparison: (
    name: string,
    signal: AbortSignal,
    expectedHead?: string,
  ) => Promise<void>;
}) {
  const tracked = shallowReactive(new Map<string, Tracked>());
  let generation = 0;
  function cancel(name: string) {
    const state = tracked.get(name);
    if (state) {
      state.request?.abort();
      state.request = undefined;
    }
  }
  function pause() {
    generation++;
    for (const name of tracked.keys()) cancel(name);
  }
  async function check(
    name: string,
    state: Tracked,
    parent?: AbortSignal,
    full = false,
  ) {
    if (state.request || options.reading(name)) return;
    const request = new AbortController();
    const signal = parent
      ? AbortSignal.any([parent, request.signal])
      : request.signal;
    state.request = request;
    try {
      if (full) {
        await options.refreshComparison(name, signal);
        return;
      }
      const head = await options.head(name, signal);
      if (signal.aborted) return;
      state.error = undefined;
      if (state.head !== undefined && state.head !== head) {
        state.change = "pending";
        state.unreviewedPush = true;
        options.invalidate(name);
      }
      state.head = head;
      if (state.change === "pending") {
        await options.refreshComparison(name, signal, head);
        if (!signal.aborted && state.change === "pending")
          state.change = "unloaded";
      }
    } catch (cause) {
      if (!signal.aborted)
        state.error =
          cause instanceof Error
            ? cause.message
            : "Could not check the branch for updates.";
    } finally {
      if (state.request === request) state.request = undefined;
    }
  }
  // Don't fan out one provider request per saved branch at once.
  async function scan(entries: [string, Tracked][], parent?: AbortSignal) {
    const version = generation;
    for (const [name, state] of entries) {
      if (version !== generation || parent?.aborted || !options.available())
        break;
      if (tracked.get(name) === state) await check(name, state, parent);
    }
  }
  function select(names: string[], checkAdded: boolean) {
    for (const name of tracked.keys()) {
      if (names.includes(name)) continue;
      cancel(name);
      tracked.delete(name);
    }
    const added: [string, Tracked][] = [];
    for (const name of names) {
      if (tracked.has(name)) continue;
      const state = shallowReactive<Tracked>({});
      tracked.set(name, state);
      added.push([name, state]);
    }
    if (added.length && checkAdded) void scan(added);
  }
  function compared({ branch, head }: BranchComparison) {
    const state = tracked.get(branch);
    if (!state) return false;
    const changed =
      !!state.change || (state.head !== undefined && state.head !== head);
    if (changed) state.unreviewedPush = true;
    state.head = head;
    state.change = undefined;
    state.error = undefined;
    return changed;
  }
  return {
    tracked,
    cancel,
    pause,
    select,
    compared,
    reviewed({ branch, head }: BranchComparison) {
      const state = tracked.get(branch);
      if (state?.head === head) state.unreviewedPush = false;
    },
    refreshCard(name: string) {
      const state = tracked.get(name);
      if (state && options.available())
        return check(name, state, undefined, true);
    },
    refresh: (signal: AbortSignal) =>
      tracked.size ? scan([...tracked], signal) : undefined,
    reset() {
      pause();
      for (const state of tracked.values()) {
        state.head = undefined;
        state.unreviewedPush = false;
        state.change = undefined;
        state.error = undefined;
      }
    },
  };
}
