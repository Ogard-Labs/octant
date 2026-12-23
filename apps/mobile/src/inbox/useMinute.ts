import { useSyncExternalStore } from "react";
import { AppState, type NativeEventSubscription } from "react-native";

const MINUTE_MS = 60_000;

const listeners = new Set<() => void>();
let current: Date | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let appState: NativeEventSubscription | undefined;

function stop(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

/** The next reading, as the next minute starts. */
function wait(): void {
  stop();
  timer = setTimeout(read, MINUTE_MS - (Date.now() % MINUTE_MS));
}

function read(): void {
  current = new Date();
  wait();
  for (const notify of listeners) notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (appState === undefined) {
    // Nobody sees an age in the background; coming forward reads at once.
    appState = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
      else if (state === "background") stop();
    });
    // The rows drew from this reading a moment ago; only an old one is read again.
    if (Math.abs(Date.now() - snapshot().getTime()) < 1_000) wait();
    else read();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop();
    appState?.remove();
    appState = undefined;
    current = undefined;
  };
}

function snapshot(): Date {
  current ??= new Date();
  return current;
}

/**
 * The time, read again as each minute starts. An age and a snooze's end have no
 * event of their own, so a quiet list drew both as they were when it last
 * changed. Every row shares this one clock.
 */
export function useMinute(): Date {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
