import { useEffect, useRef, useState } from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { Mic, X } from "../ui/icons";
import { dictationHoldsSend, type DictationPillProps } from "./composerDictation";
import { VOICE_LEVEL_INTERVAL_MS } from "./voiceLevel";
import { formatRecordingDuration, MAX_VOICE_RECORDING_MS } from "./voiceRecorder";
import "./dictation-pill.css";

/** The newest readings, one bar each, the last at the end. */
export const DICTATION_BARS = 50;
/** A bar and the gap after it, and how much taller than its own width a loud one is. */
const BAR_PITCH = 4;
const BAR_RISE = 14;
const BAR_MIDDLE = 8;
/** Below this nobody is heard: a quiet room, or a microphone that is muted. */
const HEARD_LEVEL = 0.1;
/** How long nothing is heard before the pill says so. */
const SILENT_READINGS = Math.ceil(3_000 / VOICE_LEVEL_INTERVAL_MS);
/** The end of the recording's time is counted down, so it does not come as a cut. */
const LAST_SECONDS_MS = 15_000;
const REFUSAL_SHOWN_MS = 3_000;

/** Every bar as one path: an upright stroke with round ends, a dot when it is quiet. */
function drawBars(levels: ReadonlyArray<number>): string {
  return levels
    .map((level, index) => {
      const rise = Math.max(0.01, level * BAR_RISE);
      const top = BAR_MIDDLE - rise / 2;
      return `M${String(index * BAR_PITCH + 2)} ${top.toFixed(2)}v${rise.toFixed(2)}`;
    })
    .join("");
}

const QUIET_LEVELS: ReadonlyArray<number> = Array.from({ length: DICTATION_BARS }, () => 0);
const QUIET_BARS = drawBars(QUIET_LEVELS);

type Heard = "sound" | "silence" | "unreadable";

/**
 * A dictation while it lasts: a still red dot, how loud the microphone hears
 * the person, how long it has run, and a cross that drops it. The microphone
 * beside Send ends it. What takes the bars' place is said to assistive
 * technology too; the bars and the running time are not.
 */
export function DictationPill({ dictation }: DictationPillProps) {
  const {
    phase,
    listen,
    startedAt,
    refusedSends,
    confirmedText,
    provisionalText,
    interruptedNotice,
    keepConfirmed,
  } = dictation;
  const bars = useRef<SVGPathElement>(null);
  const [heard, setHeard] = useState<Heard>("sound");
  const [refusing, setRefusing] = useState(false);
  const elapsed = useElapsed(phase === "recording" ? startedAt : undefined);

  useEffect(() => {
    if (listen === undefined) return undefined;
    let levels = QUIET_LEVELS;
    let silent = 0;
    // The bars are drawn past React: some fifteen times a second only this one
    // attribute changes.
    const stop = listen((level) => {
      levels = [...levels.slice(1), level];
      bars.current?.setAttribute("d", drawBars(levels));
      silent = level < HEARD_LEVEL ? silent + 1 : 0;
      setHeard(silent < SILENT_READINGS ? "sound" : "silence");
    });
    if (stop === undefined) setHeard("unreadable");
    return stop;
  }, [listen]);

  useEffect(() => {
    setRefusing(refusedSends > 0);
    if (refusedSends === 0) return undefined;
    const timer = window.setTimeout(() => setRefusing(false), REFUSAL_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [refusedSends]);

  const remaining = MAX_VOICE_RECORDING_MS - elapsed;
  const ending = phase === "recording" && remaining <= LAST_SECONDS_MS;
  // Read in the bars' place, or only announced while the bars say it.
  const hasLivePreview =
    phase === "recording" &&
    ((confirmedText !== undefined && confirmedText.length > 0) ||
      (provisionalText !== undefined && provisionalText.length > 0));
  const shown =
    interruptedNotice !== undefined
      ? interruptedNotice
      : phase === "transcribing" || refusing
        ? dictationHoldsSend(dictation)
        : phase === "recording" && heard === "silence" && !hasLivePreview
          ? "Not hearing anything"
          : undefined;
  const said =
    phase === "starting"
      ? "Starting microphone…"
      : ending
        ? "Recording stops in 15 seconds"
        : "Recording";
  return (
    <div
      aria-label="Dictation"
      className="thread-pill composer-notice dictation-pill"
      data-level={heard}
      data-phase={phase}
      data-streaming={dictation.streaming === true ? "true" : undefined}
      role="group"
    >
      {phase === "transcribing" ? null : (
        <OctantStatusDot tone={phase === "recording" ? "danger" : "neutral"} />
      )}
      <span
        aria-hidden="true"
        className="dictation-pill__level"
        hidden={shown !== undefined || hasLivePreview}
      >
        <svg height="16" viewBox={`0 0 ${String(DICTATION_BARS * BAR_PITCH)} 16`}>
          <path d={QUIET_BARS} ref={bars} />
        </svg>
        <span className="dictation-pill__still">
          <Mic size={16} />
          {phase === "starting" ? "Starting microphone…" : "Recording"}
        </span>
      </span>
      {hasLivePreview && shown === undefined ? (
        <span aria-live="off" className="dictation-pill__preview">
          {confirmedText ? (
            <span className="dictation-pill__confirmed">{confirmedText}</span>
          ) : null}
          {confirmedText && provisionalText ? " " : null}
          {provisionalText ? (
            <span className="dictation-pill__provisional">{provisionalText}</span>
          ) : null}
        </span>
      ) : null}
      <span
        className={shown === undefined ? "sr-only" : "thread-pill__words dictation-pill__words"}
        role="status"
      >
        {shown ?? said}
      </span>
      {keepConfirmed !== undefined && interruptedNotice !== undefined ? (
        <OctantButton onClick={keepConfirmed} size="sm" type="button" variant="secondary">
          Keep words
        </OctantButton>
      ) : null}
      {phase === "recording" ? (
        <span aria-live="off" className="dictation-pill__time">
          {ending
            ? `Stops in ${formatRecordingDuration(Math.max(0, remaining) + 999)}`
            : formatRecordingDuration(elapsed)}
        </span>
      ) : null}
      <OctantIconButton
        label="Cancel dictating"
        onClick={dictation.cancel}
        size="icon-sm"
        title="Cancel dictating (Esc)"
        type="button"
      >
        <X aria-hidden="true" size={16} />
      </OctantIconButton>
    </div>
  );
}

/** How long since `startedAt`, read four times a second; 0 while nothing records. */
function useElapsed(startedAt: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === undefined) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return startedAt === undefined ? 0 : Math.max(0, now - startedAt);
}
