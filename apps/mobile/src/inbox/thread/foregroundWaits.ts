import { AppState } from "react-native";

export async function waitForForeground(signal: AbortSignal): Promise<boolean> {
  if (AppState.currentState === "active") return true;
  return new Promise((resolve) => {
    let settled = false;
    let subscription: { remove: () => void } | undefined;
    const abort = () => finish(false);
    const finish = (active: boolean) => {
      if (settled) return;
      settled = true;
      subscription?.remove();
      signal.removeEventListener("abort", abort);
      resolve(active);
    };
    subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") finish(true);
    });
    signal.addEventListener("abort", abort, { once: true });
    if (AppState.currentState === "active") finish(true);
  });
}

/**
 * Waits out the delay, or until the app returns to the front. `onWake` is given
 * a way to end the wait early, and answers with what takes that back.
 */
export async function waitForDelayOrWake(
  signal: AbortSignal,
  delayMs: number,
  onWake?: (wake: () => void) => () => void,
): Promise<boolean> {
  if (signal.aborted) return false;
  return new Promise((resolve) => {
    let settled = false;
    let previous = AppState.currentState;
    let subscription: { remove: () => void } | undefined;
    let forget: (() => void) | undefined;
    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription?.remove();
      forget?.();
      signal.removeEventListener("abort", abort);
      resolve(completed);
    };
    const abort = () => finish(false);
    const timer = setTimeout(() => finish(true), delayMs);
    if (typeof AppState?.addEventListener === "function") {
      subscription = AppState.addEventListener("change", (next) => {
        const woke = previous !== "active" && next === "active";
        previous = next;
        if (woke) finish(true);
      });
    }
    signal.addEventListener("abort", abort, { once: true });
    forget = onWake?.(() => finish(true));
  });
}
