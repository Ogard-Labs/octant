import { useMemo } from "react";
import { byRoom, useAccountUsage } from "../../../usage/accountUsage";
import { usePlanUsageClient, usePlanUsageReading } from "../../../usage/PlanUsageContext";
import { railUsageReadings, resetPhrase, windowHours } from "../../../usage/railUsageReading";
import { usePairedProviderLimits } from "../../../usage/usePairedProviderLimits";
import { figuresReading, LOADING, type HomeFigure, type HomeWidgetReading } from "../reading";

/**
 * The plan's windows as meters, the ones closest to their limit first. They
 * come from the window's one plan reading, which the rail's rings already
 * hold, plus any connected paired computers and hub members whose plan limits
 * are readable (never inventing zeros for offline or unread computers).
 */
export function usePlanWindowsReading(): HomeWidgetReading {
  const client = usePlanUsageClient();
  const { snapshot, now } = usePlanUsageReading();
  const lines = useAccountUsage();
  const paired = usePairedProviderLimits(client !== undefined);
  return useMemo((): HomeWidgetReading => {
    if (client === undefined) {
      return { status: "unavailable", sentence: "This window cannot read plan usage." };
    }
    if (snapshot === undefined) return LOADING;
    const remoteMeters = paired.hosts.flatMap((host) => {
      if (host.freshness !== "ready" && host.freshness !== "stale") return [];
      return host.accounts.flatMap((account) => {
        const reading = railUsageReadings([account.entry], now)[0];
        if (reading === undefined) return [];
        return reading.windows.map((window) => {
          const resetsAt = reading.resetsAt.get(window.window);
          const resetMs = resetsAt === undefined ? Number.NaN : Date.parse(resetsAt);
          const spanMs = windowHours(window.window) * 60 * 60_000;
          const paceRemaining =
            Number.isFinite(resetMs) && spanMs > 0
              ? Math.min(1, Math.max(0, (resetMs - now) / spanMs))
              : undefined;
          const reset = resetPhrase(resetsAt, now);
          const note = account.stale ? (reset === undefined ? "Stale" : `${reset} · Stale`) : reset;
          return {
            id: `${account.key}:${window.window}`,
            driverKind: account.driverKind,
            displayName: account.displayName,
            window: {
              ...window,
              standing:
                window.level === "spent" ? "limit reached" : `${String(window.percent)}% left`,
              reset: note,
              paceRemaining,
            },
          };
        });
      });
    });
    // Two accounts can each have a 5-hour window; the account's name tells
    // their meters apart.
    const named = lines.length > 1 || remoteMeters.length > 0;
    const localMeters = lines.flatMap(({ instance, windows }) =>
      windows.map((window) => ({
        id: `${String(instance.id)}:${window.window}`,
        driverKind: instance.driverKind,
        displayName:
          remoteMeters.length > 0
            ? `${instance.displayName} · This computer`
            : instance.displayName,
        window,
      })),
    );
    return figuresReading(
      [...localMeters, ...remoteMeters]
        .sort((a, b) => byRoom(a.window, b.window))
        .map(
          ({ id, displayName, driverKind, window }): HomeFigure => ({
            kind: "meter",
            figure: "plan-windows",
            id,
            driverKind,
            caption: named ? `${displayName} · ${window.short}` : window.name,
            left: window.percent / 100,
            standing: window.standing,
            level: window.level,
            ...(window.paceRemaining === undefined ? {} : { pace: window.paceRemaining }),
            ...(window.reset === undefined ? {} : { note: window.reset }),
          }),
        ),
    );
  }, [client, lines, now, paired.hosts, snapshot]);
}
