import type { ProviderInstanceId } from "@octant/contracts";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import type { ComposerLimitWindow } from "../context/composerLimitWindows";
import { resetClock } from "../transcript/resetClock";
import { Calendar, Clock } from "../ui/icons";
import { usePlanUsageReading } from "../usage/PlanUsageContext";
import { railUsageReadings, readingAgePhrase, windowHours } from "../usage/railUsageReading";
import { EnvironmentRow } from "./EnvironmentGroup";

/** The one or two words a window's row leads with: "5 hours", "Week". */
function windowRowName(window: ComposerLimitWindow): string {
  const hours = windowHours(window.window);
  if (hours === 1) return "1 hour";
  if (hours > 1 && hours < 24) return `${String(hours)} hours`;
  if (hours === 24) return "Day";
  return window.short;
}

/**
 * What is left of the plan the thread's own account runs on: its shortest and
 * its longest window, never more. It draws the reading the window already
 * holds (the rail's ring reads the same one) and asks the host for nothing.
 * An account with no reading has no rows, and an old reading keeps its figure
 * and says how old it is.
 */
export function EnvironmentPlanRows(props: {
  readonly providerInstanceId: ProviderInstanceId | undefined;
}) {
  const { snapshot, now } = usePlanUsageReading();
  const { openUsage } = useComposerContextMeterScope();
  if (props.providerInstanceId === undefined || snapshot === undefined) return null;
  const account = String(props.providerInstanceId);
  const reading = railUsageReadings(
    snapshot.entries.filter((entry) => String(entry.providerInstanceId) === account),
    now,
  )[0];
  if (reading === undefined) return null;
  const age = readingAgePhrase(reading.observedAt, now);
  return [reading.inner, reading.outer].map((window) => {
    if (window === undefined) return null;
    const spent = window.level === "spent" || window.percent === 0;
    const resetsAt = reading.resetsAt.get(window.window);
    const resets = resetsAt === undefined ? undefined : `resets at ${resetClock(resetsAt, now)}`;
    const said = (standing: string) =>
      [window.name, standing, resets, age?.toLowerCase()]
        .filter((part) => part !== undefined)
        .join(", ");
    return (
      <EnvironmentRow
        ariaLabel={`${said(spent ? "limit reached" : `${String(window.percent)} percent left`)}${
          openUsage === undefined ? "" : ". Open Usage settings"
        }`}
        detail={
          spent ? (
            "Limit reached"
          ) : (
            <>
              <span className="environment-row__figure">{`${String(window.percent)}%`}</span>
              {` left${age === undefined ? "" : `, ${age.replace("Last read ", "")}`}`}
            </>
          )
        }
        icon={windowHours(window.window) < 24 ? Clock : Calendar}
        key={window.window}
        label={windowRowName(window)}
        title={said(spent ? "limit reached" : `${String(window.percent)}% left`)}
        {...(openUsage === undefined ? {} : { onClick: openUsage })}
      />
    );
  });
}
