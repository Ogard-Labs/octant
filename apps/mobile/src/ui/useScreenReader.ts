import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

// One shared AccessibilityInfo subscription across the whole app so long
// transcripts do not attach an event listener and native bridge query per bubble.
let currentRunning = false;
const listeners = new Set<() => void>();
let nativeSubscription: { readonly remove: () => void } | undefined;

function emit(next: boolean): void {
  if (next === currentRunning) return;
  currentRunning = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    if (typeof AccessibilityInfo?.isScreenReaderEnabled === "function") {
      void AccessibilityInfo.isScreenReaderEnabled()
        .then((enabled) => {
          if (listeners.size > 0) emit(enabled);
        })
        .catch(() => undefined);
    }
    if (typeof AccessibilityInfo?.addEventListener === "function") {
      nativeSubscription = AccessibilityInfo.addEventListener("screenReaderChanged", emit);
    }
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      nativeSubscription?.remove();
      nativeSubscription = undefined;
    }
  };
}

function getSnapshot(): boolean {
  return currentRunning;
}

/** Whether VoiceOver or TalkBack is running, followed as the person turns it on or off. */
export function useScreenReaderRunning(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
