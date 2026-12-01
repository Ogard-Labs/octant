/**
 * Decides which poll results may land. A timer tick never starts a request
 * while one is in flight (a slow host would otherwise stack requests), a forced
 * reload may overlap but supersedes the older request, and nothing lands after
 * dispose.
 */
export interface PollGuard {
  /** A ticket for a new request, or undefined when a timer tick must skip. */
  readonly start: (options?: { readonly force?: boolean }) => number | undefined;
  /** True when this ticket is still the newest request and may update state. */
  readonly finish: (ticket: number) => boolean;
  readonly dispose: () => void;
}

export function createPollGuard(): PollGuard {
  let latest = 0;
  let inFlight = false;
  let disposed = false;
  return {
    start(options) {
      if (disposed) return undefined;
      if (inFlight && options?.force !== true) return undefined;
      latest += 1;
      inFlight = true;
      return latest;
    },
    finish(ticket) {
      if (ticket !== latest) return false;
      inFlight = false;
      return !disposed;
    },
    dispose() {
      disposed = true;
    },
  };
}

/** Deep structural check so unchanged polled snapshots do not trigger redundant renders. */
export function samePolledValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return false;
  }
  if (left instanceof Date || right instanceof Date) {
    return (
      left instanceof Date && right instanceof Date && Object.is(left.getTime(), right.getTime())
    );
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!samePolledValue(left[index], right[index])) return false;
    }
    return true;
  }
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  const leftRecord = left as Readonly<Record<string, unknown>>;
  const rightRecord = right as Readonly<Record<string, unknown>>;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) return false;
    if (!samePolledValue(leftRecord[key], rightRecord[key])) return false;
  }
  return true;
}
