// AbortSignal exposes cancellation, not its deadline. Record it on the final
// composed signal so queue time counts when deciding whether a retry can fit.
const deadlines = new WeakMap<AbortSignal, number>();

export function setModelDeadline(signal: AbortSignal, timeoutMs: number) {
  deadlines.set(signal, performance.now() + timeoutMs);
}

export function remainingModelTime(signal: AbortSignal) {
  const end = deadlines.get(signal);
  return end === undefined ? undefined : end - performance.now();
}

export function modelRequestDeadline(timeoutMs: number) {
  const end = performance.now() + timeoutMs;
  const timeout = AbortSignal.timeout(timeoutMs);
  return {
    signal(...parents: AbortSignal[]) {
      const signal = AbortSignal.any([...parents, timeout]);
      deadlines.set(signal, end);
      return signal;
    },
  };
}
