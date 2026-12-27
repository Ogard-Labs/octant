import type { ProviderInstanceId } from "@octant/contracts";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { Calendar, Clock } from "../ui/icons";
import { usePlanUsageReading } from "../usage/PlanUsageContext";
import {
  limitWindowRowName,
  railUsageReadings,
  readingAgePhrase,
  resetPhrase,
  windowHours,
} from "../usage/railUsageReading";
import { EnvironmentRow } from "./EnvironmentGroup";

/** The reading the window already holds of the account the thread runs on. */
export function useThreadPlanReading(providerInstanceId: ProviderInstanceId | undefined) {
  const { snapshot, now } = usePlanUsageReading();
  if (providerInstanceId === undefined || snapshot === undefined) return undefined;
  const account = String(providerInstanceId);
  const reading = railUsageReadings(
    snapshot.entries.filter((entry) => String(entry.providerInstanceId) === account),
    now,
  )[0];
  return reading === undefined ? undefined : { reading, now };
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
  const plan = useThreadPlanReading(props.providerInstanceId);
  const { openUsage } = useComposerContextMeterScope();
  if (plan === undefined) return null;
  const { reading, now } = plan;
  const age = readingAgePhrase(reading.observedAt, now);
  return [reading.inner, reading.outer].map((window) => {
    if (window === undefined) return null;
    const spent = window.level === "spent" || window.percent === 0;
    const resets = resetPhrase(reading.resetsAt.get(window.window), now)?.toLowerCase();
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
        label={limitWindowRowName(window.window)}
        title={said(spent ? "limit reached" : `${String(window.percent)}% left`)}
        {...(openUsage === undefined ? {} : { onClick: openUsage })}
      />
    );
  });
}
