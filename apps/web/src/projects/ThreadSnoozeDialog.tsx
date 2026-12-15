import { threadSnoozeChoices } from "@octant/domain/thread-completion-policy";
import { useId, useState } from "react";
import { localInputFromUtcInstant, utcInstantFromLocalInput } from "../lib/localDateTime";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import type { SnoozeRequest } from "./ThreadSnooze";
import { OctantInput } from "../ui/base/OctantInput";
import { Clock } from "../ui/icons";
import "../styles/thread-snooze.css";

export function SnoozeChoices(props: {
  readonly now: Date;
  readonly onSnooze: (until: string) => void;
  readonly onCustom: () => void;
}) {
  return (
    <div className="thread-snooze__choices" role="group" aria-label="Snooze until">
      {threadSnoozeChoices(props.now).map((preset) => (
        <OctantButton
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
  const label = choosing ? "Snooze" : "Snooze until";
  const heading = useId();
  const description = useId();
  function submit(until: string) {
    onClose();
    request.onSnooze(until);
  }
  return (
    <OctantDialog
      className="thread-snooze"
      open
      label={label}
      labelledBy={heading}
      describedBy={description}
      onClose={onClose}
    >
      <h2 className="octant-dialog__title" id={heading}>
        <Clock aria-hidden="true" size={16} />
        {label}
      </h2>
      <p className="thread-snooze__subject" id={description} title={request.title}>
        {request.title}
      </p>
      {choosing ? (
        <>
          <SnoozeChoices now={new Date()} onSnooze={submit} onCustom={() => setChoosing(false)} />
          <div className="octant-dialog__actions">
            <OctantButton type="button" variant="ghost" onClick={onClose}>
              Cancel
            </OctantButton>
          </div>
        </>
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
        <OctantButton variant="ghost" type="button" onClick={props.onClose}>
          Cancel
        </OctantButton>
        <OctantButton type="submit" disabled={value.until === undefined}>
          Snooze
        </OctantButton>
      </div>
    </form>
  );
}
