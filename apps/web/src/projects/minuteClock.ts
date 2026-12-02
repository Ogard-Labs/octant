import { useSyncExternalStore } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";

const MINUTE_MS = 60_000;

const listeners = new Set<() => void>();
let stopClock: (() => void) | undefined;

function currentMinute(): number {
  return Math.floor(Date.now() / MINUTE_MS);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (stopClock === undefined) {
    // One visible interval serves every row: a list of fifty threads would
    // otherwise run fifty timers, and hidden windows skip background ticks.
    stopClock = scheduleVisibleInterval(() => {
      for (const notify of listeners) notify();
    }, MINUTE_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stopClock !== undefined) {
      stopClock();
      stopClock = undefined;
    }
  };
}

/**
 * The current time, read again once a minute, for rows that show a short age.
 * The minute only decides when to render; the value is the real time, so an
 * age never lags the minute it was drawn in.
 */
export function useMinuteClock(): number {
  useSyncExternalStore(subscribe, currentMinute, currentMinute);
  return Date.now();
}
