import { lazy, Suspense } from "react";
import type { ProviderUsageLimit, UsageResumeThreadState } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { handoffAccountOf, type HandoffAccount } from "./TranscriptHandoff";

/**
 * The composer's notice while a provider's usage limit holds the thread's
 * latest turn: who stopped it, when the limit resets, and the ways on. The
 * first way on stands on the line; the others are in the popover. The
 * transcript keeps a one-line record of the stop; the actions live only here,
 * beside the box the next message goes into.
 *
 * The caller hands it over only while the stop is current (the thread's
 * latest turn, still waiting on the limit); once the turn is released the
 * strip is gone.
 */
export interface UsageLimitStripInput {
  readonly limit: ProviderUsageLimit;
  /** "Codex — luna" style label so the line names who stopped the turn. */
  readonly provider: string;
  /** The thread's resume record, when it names this stop. */
  readonly usageResume?: UsageResumeThreadState | undefined;
  /** Sends the stopped turn again now, as the person, through ordinary admission. */
  readonly onResumeNow?: (() => void) | undefined;
  readonly onScheduleResume?: (() => void) | undefined;
  readonly onCancelResume?: (() => void) | undefined;
  /** Withheld by the caller once the thread carries a snooze of its own. */
  readonly onSnoozeAtReset?: (() => void) | undefined;
  readonly now?: number;
  /**
   * A scripted workflow run owns the stopped turn, so the person continues it
   * from the run: Open run takes the place of Resume now and Resume at reset.
   */
  readonly onOpenRun?: (() => void) | undefined;
  /** The owning run's workflow, named in the line beside Open run. */
  readonly workflow?: string | undefined;
  /**
   * Whether a run owns the turn is still being read. A Resume now clicked
   * meanwhile would be an ordinary turn that supersedes the run's own
   * continuation, so the strip shows only its line until the read lands.
   */
  readonly ownerPending?: boolean | undefined;
}

const UsageLimitStripLine = lazy(() =>
  import("./usageLimitStripParts").then(({ UsageLimitStripLine }) => ({
    default: UsageLimitStripLine,
  })),
);
const UsageLimitStripFirstAction = lazy(() =>
  import("./usageLimitStripParts").then(({ UsageLimitStripFirstAction }) => ({
    default: UsageLimitStripFirstAction,
  })),
);
const UsageLimitStripMoreActions = lazy(() =>
  import("./usageLimitStripParts").then(({ UsageLimitStripMoreActions }) => ({
    default: UsageLimitStripMoreActions,
  })),
);

/** Names the notice, and stands for its line while that is loading: a pill is its words. */
const USAGE_LIMIT_LABEL = "Usage limit";

export function usageLimitStripNotice(input: UsageLimitStripInput): ComposerNoticeItem {
  // A billing stop offers nothing at all, so its line carries no button:
  // except Open run on a turn a workflow run owns, which no billing stop changes.
  const billing = input.limit.kind === "billing";
  const offersFirst =
    input.ownerPending !== true &&
    (input.onOpenRun !== undefined || (!billing && input.onResumeNow !== undefined));
  const offersMore =
    input.ownerPending !== true &&
    !billing &&
    (input.onSnoozeAtReset !== undefined ||
      (input.onOpenRun === undefined &&
        (input.onScheduleResume !== undefined || input.onCancelResume !== undefined)));
  return {
    key: "usage-limit",
    tone: "warning",
    label: USAGE_LIMIT_LABEL,
    text: (
      <Suspense fallback={USAGE_LIMIT_LABEL}>
        <UsageLimitStripLine
          limit={input.limit}
          provider={input.provider}
          usageResume={input.usageResume}
          workflow={input.onOpenRun === undefined ? undefined : input.workflow}
          now={input.now}
        />
      </Suspense>
    ),
    ...(offersFirst
      ? {
          action: (
            <Suspense fallback={null}>
              <UsageLimitStripFirstAction input={input} />
            </Suspense>
          ),
        }
      : {}),
    ...(offersMore
      ? {
          more: (
            <Suspense fallback={null}>
              <UsageLimitStripMoreActions input={input} />
            </Suspense>
          ),
        }
      : {}),
  };
}

/**
 * The provider account alone, as the picker names it, for the strip's line.
 * One the picker leaves out keeps its name from the computer's own list.
 * Kept here, with the lazily loaded workspaces that use it, rather than in the
 * shared label module the initial window loads.
 */
export function providerInstanceLabel(
  groups: ReadonlyArray<PickerGroup>,
  accounts: ReadonlyArray<HandoffAccount>,
  providerInstanceId: unknown,
): string {
  return (
    handoffAccountOf(groups, accounts, providerInstanceId)?.displayName ??
    String(providerInstanceId)
  );
}
