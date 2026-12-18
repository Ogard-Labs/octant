import { lazy, Suspense, type ComponentType } from "react";
import type { AccountUsageLine } from "./accountUsage";

interface UsageLineProps {
  readonly line: AccountUsageLine;
  /** Round a provider's logo in the model menu, rather than the person's face. */
  readonly fit?: "logo" | undefined;
}

/**
 * The ring and its card load after the window: the figures they draw arrive
 * after it anyway. A part that cannot load leaves the face alone and the
 * account menu's Plan usage rows: thrown out of render, the failure would take
 * the whole window down for a glance at a figure. Awaited in a try for the
 * reason `importThreadRowInfoCard` is.
 */
function lazyPart(
  pick: (module: typeof import("./RailUsageRing")) => ComponentType<UsageLineProps>,
) {
  return lazy(async (): Promise<{ readonly default: ComponentType<UsageLineProps> }> => {
    try {
      return { default: pick(await import("./RailUsageRing")) };
    } catch {
      return { default: () => null };
    }
  });
}

const LazyRing = lazyPart((module) => module.RailUsageRing);
const LazyCard = lazyPart((module) => module.RailUsageCard);

/**
 * The one ring round the person's face, for the account that stops work
 * first, or round an account's logo in the model menu.
 */
export function RailUsage(props: UsageLineProps) {
  return (
    <Suspense fallback={null}>
      <LazyRing fit={props.fit} line={props.line} />
    </Suspense>
  );
}

/** That account's windows, in the card the face opens on hover or focus. */
export function RailUsageDetails(props: UsageLineProps) {
  return (
    <Suspense fallback={null}>
      <LazyCard line={props.line} />
    </Suspense>
  );
}
