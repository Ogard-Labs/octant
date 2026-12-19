import { lazy, Suspense, useContext, useEffect, useState } from "react";
import { LazyPartBoundary } from "../shell/windowNotice";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import {
  formatClockTime,
  formatDateTime,
  type TimestampFormatPreference,
} from "../theme/timestampFormat";
import { Circle, CircleAlert, CircleX, Clock, Copy, GitFork, RotateCcw } from "../ui/icons";

import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { copyText } from "./TurnActionMenu";
import { ReplyDetailContext } from "./replyDetail";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import type { RunningCommand } from "./turnActivity";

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
  /** Who produced the turn, as the model picker names it. */
  readonly provider?: string;
  /** Overrides the outcome's default word, e.g. "Waiting for your answer". */
  readonly label?: string;
  /** "Worked for 6s"; only a finished turn has one. */
  readonly workedFor?: string;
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
  /** When the turn last changed, ISO 8601; the header's hover details carry it. */
  readonly at?: string;
  /** Why the turn failed, stopped, or waits, in the sanitized words the host gives. */
  readonly reason?: string;
}

const OUTCOME_LABELS: Record<TurnHeaderOutcome, string> = {
  queued: "Queued",
  streaming: "Streaming",
  running: "Working…",
  // Keep the slot filled while paused on approval so the transcript does not
  // jump when an elapsed indicator would otherwise drop. "Needs you" is the
  // app's one name for a turn that waits on the person, as its row says.
  waiting: "Needs you",
  interrupted: "Interrupted",
  failed: "Failed",
  // A stop the person asked for is one quiet line, never a failure.
  cancelled: "You stopped this turn",
  completed: "Completed",
};

const LIVE_OUTCOMES = new Set<TurnHeaderOutcome>(["queued", "streaming", "running"]);

function outcomeIcon(outcome: TurnHeaderOutcome) {
  switch (outcome) {
    case "queued":
      return Circle;
    case "streaming":
    case "running":
      // The header draws the spinner itself; see TurnHeader.
      return undefined;
    case "waiting":
      return Clock;
    case "interrupted":
      return CircleAlert;
    case "failed":
      return CircleX;
    case "cancelled":
    case "completed":
      return undefined;
  }
}

/**
 * Shared turn metadata: active or exceptional status, and quiet completion details. The
 * provider/model stays available in the hover details with the timestamp so
 * the transcript keeps its focus on the reply itself without losing
 * provenance.
 */
export function TurnHeader(props: TurnHeaderProps) {
  const timestampFormat = useTimestampFormat();
  const Icon = outcomeIcon(props.outcome);
  // A running turn's live line is drawn at the turn's end by `TurnLiveLine`,
  // so the header holds no status while it shows.
  const liveLine = turnShowsLiveLine(props);
  const hoverDetails = [props.provider, turnTimeTitle(props.at, timestampFormat)]
    .filter((value): value is string => value !== undefined)
    .join(" · ");
  return (
    <>
      <header
        className="turn-header"
        data-outcome={props.outcome}
        {...(hoverDetails.length === 0 ? {} : { title: hoverDetails })}
      >
        {props.outcome === "completed" || liveLine ? null : (
          <span
            className="turn-header__status"
            // Only a turn still in flight, or paused on the person, is a live
            // region; a finished outcome is static text, not an announcement.
            {...(LIVE_OUTCOMES.has(props.outcome) || props.outcome === "waiting"
              ? { "aria-live": "polite" as const, role: "status" }
              : {})}
          >
            {props.outcome === "streaming" || props.outcome === "running" ? (
              <OctantSpinner size={16} />
            ) : Icon === undefined ? null : (
              <Icon aria-hidden="true" size={16} />
            )}
            <span>{props.label ?? OUTCOME_LABELS[props.outcome]}</span>
          </span>
        )}
        {props.workedFor === undefined ? null : (
          <span className="oct-activity-line turn-header__worked-for">{props.workedFor}</span>
        )}
      </header>
      {/* Static text on purpose: the transcript window remounts historical rows
          as the visible range moves, and a live role would re-announce an old
          failure every time its row scrolled back in. */}
      {props.reason === undefined ? null : <p className="turn-header__reason">{props.reason}</p>}
    </>
  );
}

/**
 * Whether a turn reads as the live line: running or streaming, with a start
 * time to count from, and no label of its own ("Waiting for your answer").
 * The header and the line both ask, so exactly one of them shows the status.
 */
export function turnShowsLiveLine(
  props: Pick<TurnHeaderProps, "outcome" | "startedAt" | "label">,
): boolean {
  return (
    props.startedAt !== undefined &&
    (props.outcome === "running" || props.outcome === "streaming") &&
    props.label === undefined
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
  props: Pick<TurnHeaderProps, "outcome" | "startedAt" | "label" | "step"> & {
    readonly liveCommand?: RunningCommand | undefined;
  },
) {
  const answersOnly = useContext(ReplyDetailContext) === "answers";
  const findOpen = useContext(RevealHiddenStepsContext);
  if (!turnShowsLiveLine(props) || props.startedAt === undefined) return null;
  const onCommand = props.liveCommand !== undefined && (!answersOnly || findOpen);
  const step = props.step === undefined || props.step.length === 0 ? undefined : props.step;
  return (
    <div className={onCommand ? "sr-only" : "turn-header"} data-outcome="running">
      <span className="turn-header__status turn-header__status--live">
        {onCommand ? null : (
          <>
            <OctantSpinner size={16} />
            <span>Working</span>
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
      <span className="turn-header__elapsed">{formatDuration(seconds)}</span>
    </>
  ) : (
    <span className="turn-activity__duration" title="Time since the turn started">
      {formatDuration(seconds)}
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

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * When a person's message was sent, under its bubble on the same edge: the
 * one time treatment the turn header also uses at its end. Renders nothing
 * for a timestamp the host did not give in a form a clock can read.
 */
export function TurnTime(props: {
  readonly at?: string | undefined;
  readonly copyValue?: string | undefined;
  /** The thread's mode, for Copy prompt link beside Copy message. */
  readonly linkMode?: "code" | "work" | "chat";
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
        <LazyPartBoundary what="Copy prompt link">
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

/**
 * How long a finished turn took, from when it was created to its last change.
 * Only a completed turn reports it: for any other outcome the last change is
 * whatever ended it, which is not the same as time spent working.
 */
export function turnWorkedFor(
  outcome: TurnHeaderOutcome,
  createdAt: string,
  updatedAt: string,
): string | undefined {
  if (outcome !== "completed") return undefined;
  const started = Date.parse(createdAt);
  const ended = Date.parse(updatedAt);
  if (Number.isNaN(started) || Number.isNaN(ended)) return undefined;
  const seconds = Math.floor((ended - started) / 1000);
  if (seconds < 1) return undefined;
  return `Worked for ${formatDuration(seconds)}`;
}

/** Clock time for today, date and time for anything older. */
export function turnTimeLabel(
  at: string | undefined,
  timestampFormat?: TimestampFormatPreference,
): string | undefined {
  if (at === undefined) return undefined;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return undefined;
  const time = formatClockTime(date, { hour: "2-digit", minute: "2-digit" }, timestampFormat);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? time
    : `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

export function turnTimeTitle(
  at: string | undefined,
  timestampFormat?: TimestampFormatPreference,
): string | undefined {
  if (at === undefined) return undefined;
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? undefined
    : formatDateTime(date, undefined, timestampFormat);
}
