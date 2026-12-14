import type {
  BranchComparison,
  BranchHead,
  BranchTargetTip,
} from "@workspace/core/contracts";
import { RepositoryRateLimitError } from "@workspace/core/repositories";
import { shallowReactive } from "vue";

export interface Tracked {
  head?: string;
  target?: BranchTargetTip;
  restore?: boolean;
  unreviewedPush?: boolean;
  // An unloaded change needs no further comparison until opened. A pending
  // change still needs to complete (or retry) the refresh that discovered it.
  change?: "unloaded" | "pending";
  request?: AbortController;
  error?: string;
}

export interface RefreshExpectation {
  head?: string;
  target?: BranchTargetTip;
  restore?: true;
}

// Keep the last confirmed head even when there is no open pane or review.
export function createBranchUpdates(options: {
  cooldown: { retryAt: number };
  available: () => boolean;
  reading: (name: string) => boolean;
  head: (name: string, signal: AbortSignal) => Promise<BranchHead>;
  target: (signal: AbortSignal) => Promise<BranchTargetTip>;
  invalidate: (name: string) => void;
  refreshComparison: (
    name: string,
    signal: AbortSignal,
    expectation?: RefreshExpectation,
  ) => Promise<void>;
}) {
  const tracked = shallowReactive(new Map<string, Tracked>());
  let lifetime = new AbortController();
  function cancel(name: string) {
    const state = tracked.get(name);
    if (state) {
      state.request?.abort();
      state.request = undefined;
    }
  }
  function pause() {
    lifetime.abort();
    lifetime = new AbortController();
    for (const name of tracked.keys()) cancel(name);
  }
  async function check(
    name: string,
    state: Tracked,
    parent?: AbortSignal,
    full = false,
    target?: () => Promise<BranchTargetTip>,
    baseline?: BranchTargetTip,
  ) {
    if (
      state.request ||
      options.reading(name) ||
      Date.now() < options.cooldown.retryAt
    )
      return;
    const request = new AbortController();
    const signal = parent
      ? AbortSignal.any([parent, request.signal])
      : request.signal;
    state.request = request;
    try {
      if (full || state.restore) {
        await options.refreshComparison(
          name,
          signal,
          full ? undefined : { restore: true },
        );
        return;
      }
      const { head, mayRestore } = await options.head(name, signal);
      if (signal.aborted) return;
      if (state.head === undefined && mayRestore) {
        state.restore = true;
        await options.refreshComparison(name, signal, { head, restore: true });
        return;
      }
      const base =
        baseline &&
        state.target === baseline &&
        state.head === head &&
        (await target?.());
      if (signal.aborted) return;
      const baseChanged =
        base &&
        state.target &&
        (state.target.name !== base.name || state.target.head !== base.head);
      state.error = undefined;
      if (state.head !== undefined && state.head !== head) {
        state.change = "pending";
        state.unreviewedPush = true;
        state.target = undefined;
        options.invalidate(name);
      }
      state.head = head;
      if (baseChanged && !state.change) {
        options.invalidate(name);
        state.restore = true;
        await options.refreshComparison(name, signal, {
          head,
          target: base,
          restore: true,
        });
        return;
      }
      if (state.change === "pending") {
        await options.refreshComparison(name, signal, { head });
        if (!signal.aborted && state.change === "pending")
          state.change = "unloaded";
      }
    } catch (cause) {
      if (!signal.aborted) {
        state.error =
          cause instanceof Error
            ? cause.message
            : "Could not check the branch for updates.";
        if (cause instanceof RepositoryRateLimitError) {
          options.cooldown.retryAt = Math.max(
            options.cooldown.retryAt,
            cause.retryAt,
          );
          return "throttled";
        }
      }
    } finally {
      if (state.request === request) state.request = undefined;
    }
  }
  // Don't fan out one provider request per saved branch at once.
  async function scan(entries: [string, Tracked][], parent?: AbortSignal) {
    const signal = parent
      ? AbortSignal.any([parent, lifetime.signal])
      : lifetime.signal;
    let target: Promise<BranchTargetTip> | undefined;
    const readTarget = () => (target ??= options.target(signal));
    // A card opened later in this scan may already have a newer target.
    const batch = entries.map(([name, state]) => ({
      name,
      state,
      baseline: state.target,
    }));
    for (const { name, state, baseline } of batch) {
      if (
        signal.aborted ||
        !options.available() ||
        Date.now() < options.cooldown.retryAt
      )
        break;
      if (
        tracked.get(name) === state &&
        (await check(name, state, signal, false, readTarget, baseline)) ===
          "throttled"
      )
        break;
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
  function compared({ branch, head, base, defaultBranch }: BranchComparison) {
    const state = tracked.get(branch);
    if (!state) return false;
    const changed =
      !!state.change || (state.head !== undefined && state.head !== head);
    if (changed) state.unreviewedPush = true;
    state.head = head;
    state.target = { name: defaultBranch, head: base };
    state.restore = false;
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
        state.target = undefined;
        state.restore = false;
        state.unreviewedPush = false;
        state.change = undefined;
        state.error = undefined;
      }
    },
  };
}
