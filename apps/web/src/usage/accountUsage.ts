import type { ProviderInstance, ProviderUsageLimitsEntry } from "@octant/contracts";
import { useMemo } from "react";
import type { ComposerLimitWindow } from "../context/composerLimitWindows";
import { usePlanUsageInstances, usePlanUsageReading } from "./PlanUsageContext";
import { railUsageReadings, readingAgePhrase, resetPhrase, windowHours } from "./railUsageReading";

/** One plan window as the rail and the account menu say it. */
export interface AccountUsageWindow extends ComposerLimitWindow {
  /**
   * What a person can still use of it, in the start screen line's words: "60%
   * left", or "Limit reached". A provider can call a window exhausted below
   * full use, and its unused share is then nothing left to spend.
   */
  readonly standing: string;
  /** "Resets in 2h 52m", when the provider said. */
  readonly reset: string | undefined;
  /** Fraction of the window's time remaining (0 to 1), when duration and reset are known. */
  readonly paceRemaining: number | undefined;
}

/** One provider's plan reading, with the account it belongs to. */
export interface AccountUsageLine {
  readonly instance: ProviderInstance;
  /** "Last read 5h ago", for a reading made hours ago. */
  readonly age: string | undefined;
  /** Every reported window, shortest first, as the start screen's line lists them. */
  readonly windows: ReadonlyArray<AccountUsageWindow>;
  /** The window that stops work first: one at its limit, else the one with the least left. */
  readonly lowest: AccountUsageWindow;
}

/**
 * What stops work first: the windows at their limit, then the least left. A
 * provider can call every window exhausted when one ran out, so among spent
 * windows the fullest is the one that did.
 */
export function byRoom(a: ComposerLimitWindow, b: ComposerLimitWindow): number {
  return Number(b.level === "spent") - Number(a.level === "spent") || a.percent - b.percent;
}

/**
 * The account the rail's one ring shows: the one whose window stops work
 * first, across every account. Of two that stand the same, the first in the
 * person's own order, so the ring does not flip between them.
 */
export function tightestUsageLine(
  lines: ReadonlyArray<AccountUsageLine>,
): AccountUsageLine | undefined {
  return lines.reduce<AccountUsageLine | undefined>(
    (tightest, line) =>
      tightest === undefined || byRoom(line.lowest, tightest.lowest) < 0 ? line : tightest,
    undefined,
  );
}

/** A phrase as it stands inside a sentence. */
function inline(phrase: string): string {
  return `${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}`;
}

/** One account's standing in words: "Claude Max, 5h 60% left, Week 80% left". */
export function usageStandingWords(line: AccountUsageLine): string {
  const windows = line.windows
    .map((window) =>
      [`${window.short} ${inline(window.standing)}`, window.reset].filter(Boolean).join(", "),
    )
    .join(", ");
  return `${line.instance.displayName}, ${windows}`;
}

/**
 * One account's windows a line each, as the start screen's pills say them:
 * "5h · 60% left · resets in 2h 52m". Two windows of one length (a week per
 * model) each take their full name, as the pills do.
 */
export function usageWindowLines(line: AccountUsageLine): ReadonlyArray<string> {
  return line.windows.map((window) => {
    const shared = line.windows.some((other) => other !== window && other.short === window.short);
    const reset = window.reset === undefined ? undefined : inline(window.reset);
    return [shared ? window.name : window.short, inline(window.standing), reset]
      .filter((part): part is string => part !== undefined)
      .join(" · ");
  });
}

/**
 * The plan readings of the accounts this window knows, in the person's own
 * order (the host's snapshot sorts by id), read from the shared usage reading
 * so the rail, the account menu and the composer ask the host once. A provider
 * that reports no window has no line.
 */
export function useAccountUsage(): ReadonlyArray<AccountUsageLine> {
  const { snapshot, now } = usePlanUsageReading();
  const instances = usePlanUsageInstances();
  return useMemo(
    () => accountUsageLines(snapshot?.entries ?? [], now, instances),
    [instances, now, snapshot],
  );
}

/**
 * The plan readings of the given accounts, in the order given. The model
 * menu passes the accounts it lists, which a window does not always hand the
 * shared reading.
 */
export function accountUsageLines(
  entries: ReadonlyArray<ProviderUsageLimitsEntry>,
  now: number,
  instances: ReadonlyArray<ProviderInstance>,
): ReadonlyArray<AccountUsageLine> {
  const readings = railUsageReadings(entries, now);
  return instances.flatMap((instance): ReadonlyArray<AccountUsageLine> => {
    const reading = readings.find((entry) => entry.providerInstanceId === String(instance.id));
    const windows = (reading?.windows ?? [])
      .map((window) => {
        const resetsAt = reading?.resetsAt.get(window.window);
        const resetMs = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
        const spanMs = windowHours(window.window) * 60 * 60_000;
        const paceRemaining =
          Number.isFinite(resetMs) && spanMs > 0
            ? Math.min(1, Math.max(0, (resetMs - now) / spanMs))
            : undefined;
        return {
          ...window,
          standing: window.level === "spent" ? "Limit reached" : `${String(window.percent)}% left`,
          reset: resetPhrase(resetsAt, now),
          paceRemaining,
        };
      })
      .sort((a, b) => windowHours(a.window) - windowHours(b.window));
    const lowest = [...windows].sort(byRoom)[0];
    return reading === undefined || lowest === undefined
      ? []
      : [{ instance, age: readingAgePhrase(reading.observedAt, now), windows, lowest }];
  });
}
