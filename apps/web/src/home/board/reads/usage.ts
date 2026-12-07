import { useMemo } from "react";
import { byRoom, useAccountUsage } from "../../../usage/accountUsage";
import { usePlanUsageClient, usePlanUsageReading } from "../../../usage/PlanUsageContext";
import { figuresReading, LOADING, type HomeFigure, type HomeWidgetReading } from "../reading";

/**
 * The plan's windows as meters, the ones closest to their limit first. They
 * come from the window's one plan reading, which the rail's rings already
 * hold, so a Usage tile asks the host nothing more and its figures always
 * agree with the rings beside it.
 */
export function usePlanWindowsReading(): HomeWidgetReading {
  const client = usePlanUsageClient();
  const { snapshot } = usePlanUsageReading();
  const lines = useAccountUsage();
  return useMemo((): HomeWidgetReading => {
    if (client === undefined) {
      return { status: "unavailable", sentence: "This window cannot read plan usage." };
    }
    if (snapshot === undefined) return LOADING;
    // Two accounts can each have a 5-hour window; the account's name tells
    // their meters apart.
    const named = lines.length > 1;
    const meters = lines.flatMap(({ instance, windows }) =>
      windows.map((window) => ({ instance, window })),
    );
    return figuresReading(
      [...meters]
        .sort((a, b) => byRoom(a.window, b.window))
        .map(
          ({ instance, window }): HomeFigure => ({
            kind: "meter",
            figure: "plan-windows",
            id: `${String(instance.id)}:${window.window}`,
            caption: named ? `${instance.displayName} · ${window.short}` : window.name,
            left: window.percent / 100,
            standing: window.standing,
            level: window.level,
            ...(window.paceRemaining === undefined ? {} : { pace: window.paceRemaining }),
            ...(window.reset === undefined ? {} : { note: window.reset }),
          }),
        ),
    );
  }, [client, lines, snapshot]);
}
