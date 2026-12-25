import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createPollGuard, samePolledValue } from "./pollGuard";
import { pollWhileActive, type AppActivity, type PollFollow } from "./pollWhileActive";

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
 *
 * `follow` names a stream that tells when the answer may have moved. While it
 * is open the timer reads only after a quiet stretch or a failed read, and a
 * notice reads at once; while it is not, the timer reads as it does without
 * one. Opening or dropping it leaves the value as it stands.
 */
export function usePolledResource<T>(
  load: () => Promise<T>,
  options: {
    readonly intervalMs: number;
    readonly enabled?: boolean;
    readonly trailingRead?: boolean;
    readonly follow?: PollFollow;
  },
): PolledResource<T> {
  const { intervalMs, enabled = true, trailingRead = false, follow } = options;
  const [state, setState] = useState<{ readonly value: T | undefined; readonly error: unknown }>({
    value: undefined,
    error: undefined,
  });
  // The guard and the runner live inside the effect so a remount (or a new
  // `load`) starts clean instead of inheriting a disposed guard.
  const runner = useRef<((force: boolean, owed?: boolean) => Promise<void>) | undefined>(undefined);
  const failing = useRef(false);

  useEffect(() => {
    // A new load (another thread or host) must not show the old one's value.
    setState({ value: undefined, error: undefined });
    failing.current = false;
    if (!enabled) return;
    const guard = createPollGuard();
    let readAgain = false;
    const run = async (force: boolean, owed = false) => {
      const ticket = guard.start({ force });
      if (ticket === undefined) {
        readAgain ||= trailingRead || owed;
        return;
      }
      // Every wake and tick so far is answered by this read.
      readAgain = false;
      let landed: boolean;
      try {
        const value = await load();
        landed = guard.finish(ticket);
        if (landed) {
          failing.current = false;
          setState((previous) =>
            previous.error === undefined && samePolledValue(previous.value, value)
              ? previous
              : { value, error: undefined },
          );
        }
      } catch (error) {
        landed = guard.finish(ticket);
        if (landed) {
          failing.current = true;
          setState((previous) => ({ value: previous.value, error }));
        }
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
      run: (owed) => void runner.current?.(false, owed),
      intervalMs,
      activity: nativeAppActivity,
      follow,
      failing: () => failing.current,
    });
  }, [enabled, follow, intervalMs]);

  const reload = useCallback(async () => {
    await runner.current?.(true);
  }, []);
  return { value: state.value, error: state.error, reload };
}
