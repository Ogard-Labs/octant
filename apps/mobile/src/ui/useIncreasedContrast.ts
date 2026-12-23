import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform } from "react-native";

// Every reply in a transcript reads this, so they share one subscription.
let increased = false;
const listeners = new Set<() => void>();
let subscription: { readonly remove: () => void } | undefined;

function update(value: boolean): void {
  if (increased === value) return;
  increased = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    // Each system has its own name for the setting.
    const android = Platform.OS === "android";
    subscription = AccessibilityInfo.addEventListener?.(
      android ? "highTextContrastChanged" : "darkerSystemColorsChanged",
      update,
    );
    const asked = android
      ? AccessibilityInfo.isHighTextContrastEnabled?.()
      : AccessibilityInfo.isDarkerSystemColorsEnabled?.();
    void asked
      ?.then((value) => {
        if (listeners.size > 0) update(value);
      })
      .catch(() => undefined);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscription?.remove();
      subscription = undefined;
    }
  };
}

const snapshot = () => increased;

/** Whether the person asked the system for more contrast. */
export function useIncreasedContrast(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
