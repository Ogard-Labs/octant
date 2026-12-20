import { useState } from "react";

export interface FieldErrors<Field extends string> {
  /** The problem to draw under the field now, if any. */
  readonly shown: (field: Field, problem: string | undefined) => string | undefined;
  /** The person typed in the field. */
  readonly type: (field: Field) => void;
  /** The person left the field. */
  readonly leave: (field: Field) => void;
  /**
   * The acting answer was pressed with a problem: every field says its own,
   * and the first wrong one, named by its element id, takes focus in view.
   */
  readonly submit: (firstId: string) => void;
}

/**
 * When a form's field says what is wrong with it: once the person typed in it
 * and left it, or pressed the acting answer. A field never typed in stays
 * quiet when left, since the line it adds moves what is under the pointer.
 * The problem itself is worked out from the values on every draw, so its line
 * is gone as soon as the value is right.
 */
export function useFieldErrors<Field extends string>(
  initiallyTyped: ReadonlyArray<Field> = [],
): FieldErrors<Field> {
  const [typed, setTyped] = useState<ReadonlySet<Field>>(() => new Set(initiallyTyped));
  const [left, setLeft] = useState<ReadonlySet<Field>>(() => new Set());
  const [submitted, setSubmitted] = useState(false);
  const add = (set: ReadonlySet<Field>, field: Field) =>
    set.has(field) ? set : new Set([...set, field]);
  return {
    shown: (field, problem) =>
      problem !== undefined && (submitted || (typed.has(field) && left.has(field)))
        ? problem
        : undefined,
    type: (field) => setTyped((current) => add(current, field)),
    leave: (field) => setLeft((current) => add(current, field)),
    submit: (firstId) => {
      setSubmitted(true);
      // After the lines are drawn, so the field and the line under it both
      // scroll into view.
      requestAnimationFrame(() => {
        const element = document.getElementById(firstId);
        element?.focus({ preventScroll: true });
        element?.scrollIntoView?.({ block: "nearest" });
        const line = element?.parentElement?.querySelector('[data-slot="field-error"]');
        line?.scrollIntoView?.({ block: "nearest" });
      });
    },
  };
}
