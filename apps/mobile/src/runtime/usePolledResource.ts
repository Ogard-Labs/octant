import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createPollGuard, samePolledValue } from "./pollGuard";
import { pollWhileActive, type AppActivity } from "./pollWhileActive";

export { samePolledValue };

export const nativeAppActivity: AppActivity = {
  isActive: () => AppState.currentState === "active",
  onChange: (listener) => {
    let active = AppState.currentState === "active";
    const subscription = AppState.addEventListener("change", (next) => {
      const nextActive = next === "active";
      if (nextActive === active) return;
      active = nextActive;
      listener(active);
    });
    return () => subscription.remove();
  },
};

export interface PolledResource<T> {
  /** The newest successful answer; kept while later reads fail. */
  readonly value: T | undefined;
  /** Set while the latest read failed, cleared by the next success. */
  readonly error: unknown;
  /** Reads now, even when a timer read is in flight. */
  readonly reload: () => Promise<void>;
}

/**
 * Reads `load` on mount and then every `intervalMs` while the app is in front.
 * A phone in a pocket does not need a refresh, so the timer idles when the app
 * is not active and reads once when it returns. A failed read keeps the last
 * value so a flaky connection does not blank what the person is deciding on.
 *
 * A timer tick or a wake that meets a read still running is dropped: the next
 * tick is soon, and following every slow read with another would keep a slow
 * host busy. `trailingRead` owes one read instead, started when the running
 * one settles, for a resource whose late answer matters more than that.
 */
export function usePolledResource<T>(
  load: () => Promise<T>,
  options: {
    readonly intervalMs: number;
    readonly enabled?: boolean;
    readonly trailingRead?: boolean;
  },
): PolledResource<T> {
  const { intervalMs, enabled = true, trailingRead = false } = options;
  const [state, setState] = useState<{ readonly value: T | undefined; readonly error: unknown }>({
    value: undefined,
    error: undefined,
  });
  // The guard and the runner live inside the effect so a remount (or a new
  // `load`) starts clean instead of inheriting a disposed guard.
  const runner = useRef<((force: boolean) => Promise<void>) | undefined>(undefined);

  useEffect(() => {
    // A new load (another thread or host) must not show the old one's value.
    setState({ value: undefined, error: undefined });
    if (!enabled) return;
    const guard = createPollGuard();
    let readAgain = false;
    const run = async (force: boolean) => {
      const ticket = guard.start({ force });
      if (ticket === undefined) {
        readAgain = trailingRead;
        return;
      }
      // Every wake and tick so far is answered by this read.
      readAgain = false;
      let landed: boolean;
      try {
        const value = await load();
        landed = guard.finish(ticket);
        if (landed) {
          setState((previous) =>
            previous.error === undefined && samePolledValue(previous.value, value)
              ? previous
              : { value, error: undefined },
          );
        }
      } catch (error) {
        landed = guard.finish(ticket);
        if (landed) setState((previous) => ({ value: previous.value, error }));
      }
      // A superseded or disposed read owes nothing, and in the background the
      // wake that follows reads anyway.
      if (landed && readAgain && nativeAppActivity.isActive()) void run(false);
    };
    runner.current = run;
    void run(false);
    return () => {
      guard.dispose();
      runner.current = undefined;
    };
  }, [load, enabled, trailingRead]);

  useEffect(() => {
    if (!enabled) return;
    return pollWhileActive({
      run: () => void runner.current?.(false),
      intervalMs,
      activity: nativeAppActivity,
    });
  }, [enabled, intervalMs]);

  const reload = useCallback(async () => {
    await runner.current?.(true);
  }, []);
  return { value: state.value, error: state.error, reload };
}
