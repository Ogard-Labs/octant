import {
  customSnoozeTime,
  defaultCustomSnooze,
  type CustomSnoozeDraft,
} from "@octant/domain/custom-snooze-time";
import { localInputFromUtcInstant } from "@octant/domain/local-date-time";
import { useId, useRef, useState, type RefObject } from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { useSnoozeChoices, useSnoozeMinute } from "./useSnoozeChoices";
import type { SnoozeRequest } from "./ThreadSnooze";
import { ThreadSnoozeChecks } from "./ThreadSnoozeChecks";
import { OctantInput } from "../ui/base/OctantInput";
import { ArrowLeft, Calendar, Clock, X } from "../ui/icons";
import { interfaceLocale } from "../theme/interfaceLocale";
import "../styles/thread-snooze.css";

export function SnoozeChoices(props: {
  readonly firstChoiceRef?: RefObject<HTMLButtonElement | null>;
  readonly focusCustom?: boolean;
  readonly onSnooze: (until: string) => void;
  readonly onCustom: () => void;
  readonly checkChoices?: SnoozeRequest["checkChoices"];
}) {
  const choices = useSnoozeChoices(props.onSnooze);
  return (
    <div className="thread-snooze__choices" role="group" aria-label="Snooze until">
      {choices.map((preset, index) => (
        <OctantButton
          ref={index === 0 ? props.firstChoiceRef : undefined}
          className="thread-snooze__choice"
          type="button"
          variant="ghost"
          key={preset.id}
          onFocus={preset.onFocus}
          onClick={preset.onClick}
        >
          <span>{preset.label}</span>
          {preset.whenLabel !== undefined && (
            <span className="thread-snooze__when">{preset.whenLabel}</span>
          )}
        </OctantButton>
      ))}
      <div className="thread-snooze__divider" />
      <OctantButton
        className="thread-snooze__choice"
        variant="ghost"
        type="button"
        autoFocus={props.focusCustom}
        onClick={props.onCustom}
      >
        Custom…
        <Calendar aria-hidden="true" className="thread-snooze__when" size={16} />
      </OctantButton>
      {props.checkChoices && (
        <ThreadSnoozeChecks key={props.checkChoices.threadId} choices={props.checkChoices} />
      )}
    </div>
  );
}

export function SnoozeDialog({
  request,
  onClose,
}: {
  readonly request: SnoozeRequest;
  readonly onClose: () => void;
}) {
  const [step, setStep] = useState<"choices" | "custom" | "back">(
    request.choosePreset ? "choices" : "custom",
  );
  const choosing = step !== "custom";
  const [draft, setDraft] = useState(() => defaultCustomSnooze(new Date()));
  const firstChoice = useRef<HTMLButtonElement>(null);
  const label = choosing ? "Snooze" : "Snooze until";
  const heading = useId();
  const description = useId();
  function submit(until: string) {
    onClose();
    request.onSnooze(until);
  }
  return (
    <OctantDialog
      className={choosing ? "thread-snooze thread-snooze--choosing" : "thread-snooze"}
      {...(choosing ? { initialFocus: firstChoice } : {})}
      open
      label={label}
      labelledBy={heading}
      describedBy={description}
      onClose={onClose}
    >
      <div className="octant-dialog__head">
        {!choosing && (
          <OctantIconButton
            label="Back to snooze choices"
            type="button"
            onClick={() => setStep("back")}
          >
            <ArrowLeft aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        <h2 className="octant-dialog__title" id={heading}>
          {choosing && <Clock aria-hidden="true" size={16} />}
          {label}
        </h2>
        {choosing && (
          <OctantIconButton label="Close snooze" type="button" onClick={onClose}>
            <X aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
      </div>
      <p className="thread-snooze__subject" id={description} title={request.title}>
        {request.title}
      </p>
      {choosing ? (
        <SnoozeChoices
          firstChoiceRef={firstChoice}
          focusCustom={step === "back"}
          onSnooze={submit}
          onCustom={() => setStep("custom")}
          checkChoices={
            request.checkChoices && {
              ...request.checkChoices,
              choose: (threadId, choice) => {
                onClose();
                request.checkChoices?.choose(threadId, choice);
              },
            }
          }
        />
      ) : (
        <CustomSnoozeTime draft={draft} onChange={setDraft} onClose={onClose} onSubmit={submit} />
      )}
    </OctantDialog>
  );
}

function customTime(draft: CustomSnoozeDraft, now: number) {
  const time = customSnoozeTime(draft, now);
  return time.status === "ok"
    ? { until: time.until }
    : {
        error:
          time.reason === "not-in-future"
            ? "Choose a time in the future."
            : "Choose a valid local date and time.",
      };
}

/**
 * "Wakes Wednesday, in 15 hours (GMT+1)": what the two fields do not say. The
 * browser draws the fields in the computer's own order and clock, which a page
 * cannot read, so a date written out here could read another way than theirs.
 */
function wakeSummary(until: string, now: number): string {
  const wake = new Date(until);
  const part = (options: Intl.DateTimeFormatOptions, type: Intl.DateTimeFormatPartTypes) =>
    new Intl.DateTimeFormat(interfaceLocale, options)
      .formatToParts(wake)
      .find((entry) => entry.type === type)?.value ?? "";
  const minutes = Math.max(1, Math.round((wake.getTime() - now) / 60_000));
  const hours = Math.round(minutes / 60);
  const days = calendarDaysBetween(new Date(now), wake);
  const [count, unit] =
    minutes < 60
      ? ([minutes, "minute"] as const)
      : hours < 24 || days === 0
        ? ([hours, "hour"] as const)
        : ([days, "day"] as const);
  const away = new Intl.RelativeTimeFormat("en").format(count, unit);
  return `Wakes ${part({ weekday: "long" }, "weekday")}, ${away} (${part({ timeZoneName: "short" }, "timeZoneName")})`;
}

function calendarDaysBetween(from: Date, to: Date): number {
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((day(to) - day(from)) / 86_400_000);
}

function CustomSnoozeTime(props: {
  readonly draft: CustomSnoozeDraft;
  readonly onChange: (draft: CustomSnoozeDraft) => void;
  readonly onClose: () => void;
  readonly onSubmit: (until: string) => void;
}) {
  const { date, time } = props.draft;
  const [now, setNow] = useState(Date.now);
  const submitRef = useRef<HTMLButtonElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const hint = useId();
  function refreshPreview(current: number) {
    const checked = customTime(props.draft, current);
    // Move focus before Chromium drops it when the submit button becomes disabled.
    if (checked.until === undefined && document.activeElement === submitRef.current) {
      timeRef.current?.focus();
    }
    setNow(current);
    return checked;
  }
  useSnoozeMinute((current) => refreshPreview(current.getTime()));
  const value = customTime(props.draft, now);
  const summary = value.until === undefined ? value.error : wakeSummary(value.until, now);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const checked = refreshPreview(Date.now());
        if (checked.until !== undefined) props.onSubmit(checked.until);
      }}
    >
      <div className="thread-snooze__fields">
        <label>
          Date
          <OctantInput
            type="date"
            autoFocus
            min={localInputFromUtcInstant(new Date(now).toISOString()).slice(0, 10)}
            max="9999-12-31"
            value={date}
            aria-describedby={hint}
            onChange={(e) => {
              props.onChange({ date: e.target.value, time });
              setNow(Date.now());
            }}
          />
        </label>
        <label>
          Time
          <OctantInput
            ref={timeRef}
            type="time"
            value={time}
            aria-describedby={hint}
            onChange={(e) => {
              props.onChange({ date, time: e.target.value });
              setNow(Date.now());
            }}
          />
        </label>
      </div>
      <p
        aria-live="polite"
        className="thread-snooze__summary"
        data-invalid={value.error !== undefined}
        id={hint}
      >
        {value.until !== undefined && <Clock aria-hidden="true" size={16} />}
        {summary}
      </p>
      <div className="octant-dialog__actions">
        <OctantButton variant="secondary" type="button" onClick={props.onClose}>
          Cancel
        </OctantButton>
        <OctantButton ref={submitRef} type="submit" disabled={value.until === undefined}>
          Snooze
        </OctantButton>
      </div>
    </form>
  );
}
