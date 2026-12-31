import { Minus, Plus } from "../icons";
import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { OctantButton } from "./OctantButton";
import { OctantFieldError } from "./OctantField";
import { OctantInput } from "./OctantInput";
import { fieldPaint } from "../shadcn/field-paint";

export interface OctantNumberStepperProps {
  /**
   * Reports a typed number only when the field is left or Enter is pressed,
   * for a number whose lower values cannot be taken back.
   */
  readonly commitOnly?: boolean;
  /**
   * Draws a plain right-aligned number field ({@link OctantNumberFieldBox}) with
   * no buttons: the arrow keys step it. Settings rows use it, because a minus and
   * a plus beside a number made every numeric row louder than its label.
   */
  readonly field?: boolean;
  /** Replace the editor without losing a partially typed number or committing it on blur. */
  readonly readOnlyText?: string | undefined;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly onChange: (value: number) => void;
  /** A separate Save action must wait while the field differs from the committed value. */
  readonly onDraftPendingChange?: (pending: boolean) => void;
  /** Whether `value` is the one that is kept, where a Save or no "Saved" mark says so. */
  readonly saved?: boolean;
  readonly step?: number;
  readonly suffix?: string | undefined;
  readonly value: number;
}

/**
 * The box of a number: the field's paint round the number and its unit, which
 * end together on the field's own inset. The box is the number's label, so a
 * press on the unit puts the caret in the number.
 */
export function OctantNumberFieldBox(props: {
  readonly suffix?: string | undefined;
  readonly invalid?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <label
      className={`octant-number-field__box ${fieldPaint}`}
      data-invalid={props.invalid === true ? "true" : undefined}
    >
      {props.children}
      {props.suffix === undefined ? null : (
        <span className="octant-number-field__suffix">{props.suffix}</span>
      )}
    </label>
  );
}

export function OctantNumberStepper(props: OctantNumberStepperProps) {
  const step = props.step ?? 1;
  const decimals = decimalPlaces(step);
  const [draft, setDraft] = useState(String(props.value));
  // Why the last committed value is not what was typed: kept from the clamp
  // until the next keystroke, so a limit never changes a number unsaid.
  const [clampedTo, setClampedTo] = useState<"min" | "max">();
  const noteId = useId();
  // Follow a new value during render, not in an effect. An effect also ran on
  // mount, and when the stepper mounted outside act (a settings panel that
  // appears once its load resolves) a first edit could land before it: React
  // flushed the pending effect after queuing the edit, so the field snapped
  // back to the old value and the next keystroke appended to it.
  const [shownValue, setShownValue] = useState(props.value);
  if (props.value !== shownValue) {
    setShownValue(props.value);
    setDraft(String(props.value));
  }
  const { onDraftPendingChange } = props;
  const pending = draft.trim() === "" || Number(draft) !== props.value;
  useLayoutEffect(() => {
    onDraftPendingChange?.(pending);
  }, [onDraftPendingChange, pending]);
  if (props.readOnlyText !== undefined) {
    return (
      <span className="octant-number-field window-no-drag">
        <OctantNumberFieldBox>
          <OctantInput
            key="read-only"
            aria-label={props.label}
            className="octant-number-field__input"
            readOnly
            unstyled
            value={props.readOnlyText}
          />
        </OctantNumberFieldBox>
      </span>
    );
  }
  const commit = (next: number) => {
    const bounded = Math.min(props.max, Math.max(props.min, next));
    setClampedTo(next > props.max ? "max" : next < props.min ? "min" : undefined);
    const normalized = Number(bounded.toFixed(decimals));
    setDraft(String(normalized));
    props.onChange(normalized);
  };
  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed === "") {
      setDraft(String(props.value));
      return;
    }
    const next = Number(trimmed);
    if (!Number.isFinite(next)) {
      setDraft(String(props.value));
      return;
    }
    commit(next);
  };

  if (props.field === true) {
    // A number past the top can only grow as more digits come, so it is said
    // while it is typed; one under the bottom may still be on its way to a
    // valid one ("7" of "75"), so it is said once the field commits it.
    const typed = Number(draft);
    const over = draft.trim() !== "" && Number.isFinite(typed) && typed > props.max;
    const bound = over ? "max" : clampedTo;
    const unit = props.suffix === undefined ? "" : ` ${props.suffix}`;
    const note =
      bound === "max"
        ? `Up to ${String(props.max)}${unit}`
        : bound === "min"
          ? `At least ${String(props.min)}${unit}`
          : undefined;
    return (
      <span className="octant-number-field window-no-drag">
        <OctantNumberFieldBox invalid={over} suffix={props.suffix}>
          <OctantInput
            aria-describedby={note === undefined ? undefined : noteId}
            aria-invalid={over ? true : undefined}
            aria-label={props.label}
            className="octant-number-field__input"
            data-text-saved={
              props.saved === undefined
                ? undefined
                : props.saved && draft.trim() !== "" && Number(draft) === props.value
            }
            unstyled
            max={props.max}
            min={props.min}
            onChange={(event) => {
              const nextDraft = event.currentTarget.value;
              setDraft(nextDraft);
              setClampedTo(undefined);
              const next = Number(nextDraft);
              if (
                props.commitOnly !== true &&
                nextDraft !== "" &&
                Number.isFinite(next) &&
                next >= props.min &&
                next <= props.max
              ) {
                props.onChange(Number(next.toFixed(decimals)));
              }
            }}
            onBlur={commitDraft}
            onFocus={() => setClampedTo(undefined)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitDraft();
            }}
            step={step}
            type="number"
            value={draft}
          />
        </OctantNumberFieldBox>
        {note === undefined ? null : (
          <OctantFieldError className="octant-number-field__note" id={noteId}>
            {note}
          </OctantFieldError>
        )}
      </span>
    );
  }

  return (
    <span className="octant-number-stepper window-no-drag">
      <OctantButton
        aria-label={`Decrease ${props.label}`}
        className="octant-number-stepper__button rounded-none"
        disabled={props.value <= props.min}
        onClick={() => commit(props.value - step)}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Minus aria-hidden="true" size={16} />
      </OctantButton>
      <OctantInput
        aria-label={props.label}
        className="octant-number-stepper__input"
        unstyled
        max={props.max}
        min={props.min}
        onChange={(event) => {
          const nextDraft = event.currentTarget.value;
          setDraft(nextDraft);
          const next = Number(nextDraft);
          if (nextDraft !== "" && Number.isFinite(next) && next >= props.min && next <= props.max) {
            props.onChange(Number(next.toFixed(decimals)));
          }
        }}
        onBlur={commitDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter") commitDraft();
        }}
        step={step}
        type="number"
        value={draft}
      />
      {props.suffix === undefined ? null : (
        <span className="octant-number-stepper__suffix">{props.suffix}</span>
      )}
      <OctantButton
        aria-label={`Increase ${props.label}`}
        className="octant-number-stepper__button rounded-none"
        disabled={props.value >= props.max}
        onClick={() => commit(props.value + step)}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Plus aria-hidden="true" size={16} />
      </OctantButton>
    </span>
  );
}

function decimalPlaces(value: number): number {
  const text = String(value);
  const decimal = text.indexOf(".");
  return decimal === -1 ? 0 : text.length - decimal - 1;
}
