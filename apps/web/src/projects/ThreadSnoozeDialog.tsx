import { threadSnoozeChoices } from "@octant/domain/thread-completion-policy";
import { useId, useRef, useState, type RefObject } from "react";
import { localInputFromUtcInstant, utcInstantFromLocalInput } from "../lib/localDateTime";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import type { SnoozeRequest } from "./ThreadSnooze";
import { OctantInput } from "../ui/base/OctantInput";
import { Calendar, Clock, X } from "../ui/icons";
import "../styles/thread-snooze.css";

export function SnoozeChoices(props: {
  readonly now: Date;
  readonly firstChoiceRef?: RefObject<HTMLButtonElement | null>;
  readonly onSnooze: (until: string) => void;
  readonly onCustom: () => void;
}) {
  return (
    <div className="thread-snooze__choices" role="group" aria-label="Snooze until">
      {threadSnoozeChoices(props.now).map((preset, index) => (
        <OctantButton
          ref={index === 0 ? props.firstChoiceRef : undefined}
          className="thread-snooze__choice"
          type="button"
          variant="ghost"
          key={preset.id}
          onClick={() => props.onSnooze(preset.until)}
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
        onClick={props.onCustom}
      >
        Custom…
        <Calendar aria-hidden="true" className="thread-snooze__when" size={16} />
      </OctantButton>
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
  const [choosing, setChoosing] = useState(request.choosePreset === true);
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
        <h2 className="octant-dialog__title" id={heading}>
          <Clock aria-hidden="true" size={16} />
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
          now={new Date()}
          firstChoiceRef={firstChoice}
          onSnooze={submit}
          onCustom={() => setChoosing(false)}
        />
      ) : (
        <CustomSnoozeTime onClose={onClose} onSubmit={submit} />
      )}
    </OctantDialog>
  );
}

function customTime(local: string, now: number) {
  const until = utcInstantFromLocalInput(local);
  // A local time in the spring clock gap parses as a different hour. Never
  // silently send that adjusted time or an extended year the host rejects.
  if (until === undefined || until.length !== 24 || localInputFromUtcInstant(until) !== local)
    return { error: "Choose a valid local date and time." };
  if (Date.parse(until) <= now) return { error: "Choose a time in the future." };
  return { until };
}

function CustomSnoozeTime(props: {
  readonly onClose: () => void;
  readonly onSubmit: (until: string) => void;
}) {
  const [date, setDate] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0, 0, 0);
    return localInputFromUtcInstant(date.toISOString()).slice(0, 10);
  });
  const [time, setTime] = useState("09:00");
  const [now, setNow] = useState(Date.now);
  const hint = useId();
  const local = date + "T" + time;
  const value = customTime(local, now);
  const summary =
    value.until === undefined
      ? value.error
      : new Date(value.until).toLocaleString(undefined, {
          weekday: "long",
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "short",
        });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const current = Date.now();
        const checked = customTime(local, current);
        if (checked.until === undefined) {
          setNow(current);
          return;
        }
        props.onSubmit(checked.until);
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
              setDate(e.target.value);
              setNow(Date.now());
            }}
          />
        </label>
        <label>
          Time
          <OctantInput
            type="time"
            value={time}
            aria-describedby={hint}
            onChange={(e) => {
              setTime(e.target.value);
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
        {summary}
      </p>
      <div className="octant-dialog__actions">
        <OctantButton variant="outline" type="button" onClick={props.onClose}>
          Cancel
        </OctantButton>
        <OctantButton type="submit" disabled={value.until === undefined}>
          Snooze
        </OctantButton>
      </div>
    </form>
  );
}
