import type { ThreadRoute } from "@octant/contracts/thread-route";
import { lazy, Suspense, useContext, useEffect, useState } from "react";
import { LazyPartBoundary } from "../shell/windowNotice";
import { turnDurationLabel } from "@octant/domain/turn-outcome-words";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION } from "@octant/theme/work-presentation";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import {
  formatClockTime,
  formatDateTime,
  type TimestampFormatPreference,
} from "../theme/timestampFormat";
import { Copy, GitFork, RotateCcw } from "../ui/icons";

import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";
import { copyText } from "./TurnActionMenu";
import { ReplyDetailContext } from "./replyDetail";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import type { RunningCommand } from "./turnActivity";
import { interfaceLocale } from "../theme/interfaceLocale";

const CopyPromptLinkButton = lazy(() =>
  import("./CopyPromptLinkButton").then(({ CopyPromptLinkButton }) => ({
    default: CopyPromptLinkButton,
  })),
);

/**
 * The state a turn can be read in, across Chat, Work, and Code. Each mode maps
 * its own lifecycle onto these words so a person learns one vocabulary.
 */
export type TurnHeaderOutcome =
  | "queued"
  | "streaming"
  | "running"
  | "waiting"
  | "interrupted"
  | "failed"
  | "cancelled"
  | "completed";

export interface TurnHeaderProps {
  readonly outcome: TurnHeaderOutcome;
  /**
   * What holds the turn, from the shared state table: the ask it waits on, a
   * usage limit, or something that is not the person. It is drawn in place of
   * the outcome's own mark and word.
   */
  readonly held?: StatusPresentation | undefined;
  /**
   * The card above the message box asks what holds the turn. The state is then
   * said to assistive technology alone; a view with no such card draws it.
   */
  readonly askedByCard?: boolean | undefined;
  /**
   * When the turn started, ISO 8601. With it, a running turn reads "Working ·
   * 12s · step" and counts from this moment, not from when the row mounted.
   */
  readonly startedAt?: string;
  /**
   * The title of the step the turn is on, for the running line. Omitted when
   * no step is running, and while the reply text streams.
   */
  readonly step?: string | undefined;
  /** Why the turn failed, stopped, or waits, in the sanitized words the host gives. */
  readonly reason?: string;
}

/** Each outcome in the shared state table; `held` says more of a turn that waits. */
const OUTCOME_PRESENTATION: Readonly<Record<TurnHeaderOutcome, StatusPresentation>> = {
  queued: RUN_STATUS_PRESENTATION.queued,
  streaming: RUN_STATUS_PRESENTATION.running,
  running: RUN_STATUS_PRESENTATION.running,
  // An ask names itself through `held`; what is left is a turn the host parked.
  waiting: RUN_STATUS_PRESENTATION.waiting,
  interrupted: RUN_STATUS_PRESENTATION.interrupted,
  failed: RUN_STATUS_PRESENTATION.failed,
  // A stop the person asked for is one quiet line, never a failure.
  cancelled: { ...RUN_STATUS_PRESENTATION.cancelled, label: "You stopped this turn" },
  completed: RUN_STATUS_PRESENTATION.completed,
};

/** The word a turn's outcome reads as, for a name that includes it. */
export function turnOutcomeWord(outcome: TurnHeaderOutcome): string {
  return OUTCOME_PRESENTATION[outcome].label;
}

const LIVE_OUTCOMES = new Set<TurnHeaderOutcome>(["queued", "streaming", "running"]);

/**
 * What is unusual about a turn, above its reply: it waits, it failed, it was
 * stopped. A completed turn has nothing to say here, and neither has a running
 * one whose live line stands at its end; who answered, when and for how long is
 * the reply's foot line (`TurnActions`).
 */
export function TurnHeader(props: TurnHeaderProps) {
  const presentation = props.held ?? OUTCOME_PRESENTATION[props.outcome];
  // A running turn's live line is drawn at the turn's end by `TurnLiveLine`,
  // so the header holds no status while it shows.
  const quiet = props.outcome === "completed" || turnShowsLiveLine(props);
  const asked = props.askedByCard === true && props.held !== undefined;
  return (
    <>
      {quiet ? null : asked ? (
        <span aria-live="polite" className="visually-hidden" role="status">
          {presentation.label}
        </span>
      ) : (
        <header className="turn-header" data-outcome={props.outcome}>
          <span
            className="turn-header__status"
            data-tone={presentation.tone}
            // Only a turn still in flight, or paused on the person, is a live
            // region; a finished outcome is static text, not an announcement.
            {...(LIVE_OUTCOMES.has(props.outcome) || props.outcome === "waiting"
              ? { "aria-live": "polite" as const, role: "status" }
              : {})}
          >
            {props.outcome === "cancelled" ? null : <StatusMark state={presentation} />}
            <span>{presentation.label}</span>
          </span>
        </header>
      )}
      {/* Static text on purpose: the transcript window remounts historical rows
          as the visible range moves, and a live role would re-announce an old
          failure every time its row scrolled back in. */}
      {props.reason === undefined ? null : <p className="turn-header__reason">{props.reason}</p>}
    </>
  );
}

/**
 * What to do about a turn that failed or was cut off: the person's message goes
 * back to the composer, to change or send as it is. It never sends by itself,
 * since the turn may have done part of the work.
 */
export function TurnResendAction(props: {
  readonly onResend: () => void;
  /** Given when the account stopped the turn: sending again would only fail again. */
  readonly onOpenProviders?: (() => void) | undefined;
}) {
  return (
    <p className="turn-header__resend">
      {props.onOpenProviders === undefined ? null : (
        <OctantButton onClick={props.onOpenProviders} size="sm" type="button" variant="secondary">
          Provider settings
        </OctantButton>
      )}
      <OctantButton onClick={props.onResend} size="sm" type="button" variant="secondary">
        Edit and resend
      </OctantButton>
    </p>
  );
}

/**
 * Whether a turn reads as the live line: running or streaming, with a start
 * time to count from, and nothing that holds it.
 * The header and the line both ask, so exactly one of them shows the status.
 */
export function turnShowsLiveLine(
  props: Pick<TurnHeaderProps, "outcome" | "startedAt" | "held">,
): boolean {
  return (
    props.startedAt !== undefined &&
    (props.outcome === "running" || props.outcome === "streaming") &&
    props.held === undefined
  );
}

/**
 * "Working · 12s · Read" at the end of a running turn, under its reply and task
 * list, so the line stays beside the newest content however long the turn
 * grows; in the header it scrolled away with the top of the turn. The clock is
 * outside the live region: only a change of step is announced, politely, never
 * each second. The live region is always present so the first step is
 * announced when it fills it. Draws nothing once the turn is not live.
 */
export function TurnLiveLine(
  props: Pick<TurnHeaderProps, "outcome" | "startedAt" | "held" | "step"> & {
    readonly liveCommand?: RunningCommand | undefined;
  },
) {
  const answersOnly = useContext(ReplyDetailContext) === "answers";
  const findOpen = useContext(RevealHiddenStepsContext);
  if (!turnShowsLiveLine(props) || props.startedAt === undefined) return null;
  const onCommand = props.liveCommand !== undefined && (!answersOnly || findOpen);
  const step = props.step === undefined || props.step.length === 0 ? undefined : props.step;
  return (
    <div className={onCommand ? "sr-only" : "turn-header turn-live-line"} data-outcome="running">
      <span className="turn-header__status turn-header__status--live">
        {onCommand ? null : (
          <>
            <StatusMark state={OUTCOME_PRESENTATION.running} />
            <span className="turn-header__live-word">{OUTCOME_PRESENTATION.running.label}</span>
            <TurnElapsed startedAt={props.startedAt} inline />
            {step === undefined ? null : <span aria-hidden="true">·</span>}
          </>
        )}
        <span aria-live="polite" className="turn-header__step" role="status">
          {step}
        </span>
      </span>
    </div>
  );
}

/** The same turn clock moves between the live line and a command's row. */
export function TurnElapsed(props: { readonly startedAt: string; readonly inline?: boolean }) {
  const seconds = useElapsedSeconds(props.startedAt);
  if (seconds === undefined) return null;
  return props.inline ? (
    <>
      <span aria-hidden="true">·</span>
      <span className="turn-header__elapsed">{turnDurationLabel(seconds)}</span>
    </>
  ) : (
    <span className="turn-activity__duration" title="Time since the turn started">
      {turnDurationLabel(seconds)}
    </span>
  );
}

/**
 * Whole seconds since the turn started, once a second while the line is
 * mounted; the timer goes with it. Absent for a start time that is not a date.
 */
function useElapsedSeconds(startedAt: string): number | undefined {
  const start = Date.parse(startedAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (Number.isNaN(start)) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  return Number.isNaN(start) ? undefined : Math.max(0, Math.floor((now - start) / 1000));
}

/**
 * When a person's message was sent, under its bubble on the same edge: the
 * one time treatment a reply's foot line also uses. Renders nothing
 * for a timestamp the host did not give in a form a clock can read.
 */
export function TurnTime(props: {
  readonly at?: string | undefined;
  readonly copyValue?: string | undefined;
  /** The thread's mode, for Copy prompt link beside Copy message. */
  readonly linkMode?: ThreadRoute;
  readonly onRegenerate?: (() => void) | undefined;
  readonly onFork?: (() => void) | undefined;
  readonly forkDisabled?: boolean | undefined;
}) {
  const timestampFormat = useTimestampFormat();
  const label = turnTimeLabel(props.at, timestampFormat);

  return (
    <span className="turn-message-meta">
      {props.copyValue === undefined || props.copyValue.length === 0 ? null : (
        <OctantIconButton
          label="Copy message"
          onClick={() => void copyText(props.copyValue ?? "")}
          size="icon-sm"
          variant="ghost"
        >
          <Copy aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
      {props.linkMode === undefined || !props.copyValue ? null : (
        <LazyPartBoundary what="the prompt's link">
          <Suspense fallback={null}>
            <CopyPromptLinkButton mode={props.linkMode} text={props.copyValue} />
          </Suspense>
        </LazyPartBoundary>
      )}
      {props.onFork === undefined ? null : (
        <OctantIconButton
          label="Fork from here"
          onClick={props.onFork}
          disabled={props.forkDisabled}
          size="icon-sm"
          variant="ghost"
        >
          <GitFork aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
      {props.onRegenerate === undefined ? null : (
        <OctantIconButton
          label="Regenerate response"
          onClick={props.onRegenerate}
          size="icon-sm"
          variant="ghost"
        >
          <RotateCcw aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
      {label === undefined ? null : (
        <time
          className="oct-activity-line turn-time"
          dateTime={props.at}
          title={turnTimeTitle(props.at, timestampFormat)}
        >
          {label}
        </time>
      )}
    </span>
  );
}

/** Clock time for today, date and time for anything older. */
export function turnTimeLabel(
  at: string | undefined,
  timestampFormat?: TimestampFormatPreference,
): string | undefined {
  if (at === undefined) return undefined;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return undefined;
  const time = formatClockTime(date, { timeStyle: "short" }, timestampFormat);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? time
    : `${date.toLocaleDateString(interfaceLocale, { month: "short", day: "numeric" })} ${time}`;
}

export function turnTimeTitle(
  at: string | undefined,
  timestampFormat?: TimestampFormatPreference,
): string | undefined {
  if (at === undefined) return undefined;
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? undefined
    : formatDateTime(date, { dateStyle: "medium", timeStyle: "medium" }, timestampFormat);
}
