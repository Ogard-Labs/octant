import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// A scrolling list may have dozens of swipe trays. Read the setting once and
// keep motion off until the native answer arrives.
const listeners = new Set<() => void>();
let reduced: boolean | undefined;
let subscription: { remove(): void } | undefined;

function update(value: boolean) {
  if (reduced === value) return;
  reduced = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    subscription = AccessibilityInfo.addEventListener?.("reduceMotionChanged", update);
    const current = subscription;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((value) => {
        if (listeners.size > 0 && subscription === current && reduced === undefined) update(value);
      })
      .catch(() => undefined);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscription?.remove();
      subscription = undefined;
      reduced = undefined;
    }
  };
}

const snapshot = () => reduced ?? true;

/** Whether the person turned on the system's Reduce Motion; a moving part then jumps. */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
