import {
  useCallback,
  useMemo,
  useRef,
  type FocusEvent,
  type FormEvent,
  type RefObject,
} from "react";
import type { DialogPresence } from "../ui/base/OctantDialogPresence";

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Fields a person writes in: words, or a secret. A search is neither. */
function isTextField(target: EventTarget): target is TextField {
  if (target instanceof HTMLTextAreaElement) return true;
  return (
    target instanceof HTMLInputElement &&
    ["text", "url", "email", "tel", "number", "password"].includes(target.type)
  );
}

/** A key pasted into a text area is marked, since a text area has no password form. */
function isSecret(field: TextField): boolean {
  return field.type === "password" || field.dataset["secret"] !== undefined;
}

/** What each field held when the person came to it, or its row last said Saved. */
const accepted = new WeakMap<TextField, string>();

/** The change a person made in this row is kept, and so are the words it now holds. */
export function rememberSavedRow(row: Element): void {
  for (const field of row.querySelectorAll<TextField>("input, textarea")) {
    // A form in the row has a Save of its own, which this change was not.
    if (field.closest("form") === null) accepted.set(field, field.value);
  }
}

/**
 * Whether what a field holds is already kept: it held the same before, the row
 * said Saved for it, or the form that keeps showing what it saved marks itself
 * with `data-text-saved`. Anything else counts as unsaved, a field that was
 * emptied too, so nothing is ever lost.
 */
function isSaved(field: TextField): boolean {
  return (
    (accepted.get(field) ?? "") === field.value ||
    field.closest('[data-text-saved="true"]') !== null
  );
}

/** Empties a field, telling React as typing would. */
function empty(field: TextField): void {
  const { prototype } =
    field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export interface TypedText {
  /** Goes on the layer. A dialog a page opened is part of the page, wherever it stands. */
  readonly layerProps: {
    readonly ref: RefObject<HTMLDivElement | null>;
    readonly onFocusCapture: (event: FocusEvent) => void;
    readonly onInputCapture: (event: FormEvent) => void;
  };
  /**
   * Called in a layout effect as the person leaves what the layer holds. `gone`
   * is called once nothing typed there is unsaved: at once, or when the save a
   * field made as it was left has been accepted. Text nobody saved stays, a
   * secret among it is emptied. What it returns stops the waiting.
   */
  readonly leave: (gone: () => void) => () => void;
}

/** Text typed in a part of Settings, which outlives leaving it until it is saved. */
export function useTypedText(): TypedText {
  const layer = useRef<HTMLDivElement>(null);
  const typed = useRef(new Set<TextField>());
  const onFocusCapture = useCallback(({ target }: FocusEvent) => {
    if (isTextField(target) && !accepted.has(target)) accepted.set(target, target.value);
  }, []);
  const onInputCapture = useCallback((event: FormEvent) => {
    if (isTextField(event.target)) typed.current.add(event.target);
  }, []);
  const leave = useCallback((gone: () => void) => {
    // A field that saves as it loses focus is asked first: React hears no blur
    // from a field it takes down, so one that had been cleared kept its value.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && layer.current?.contains(focused) === true) focused.blur();
    const secrets = [...typed.current].filter((field) => field.isConnected && isSecret(field));
    const allSaved = () => {
      typed.current = new Set(
        [...typed.current].filter(
          (field) => field.isConnected && !isSecret(field) && !isSaved(field),
        ),
      );
      return typed.current.size === 0;
    };
    if (allSaved() || layer.current === null) {
      gone();
      return () => undefined;
    }
    for (const field of secrets) empty(field);
    // A save answers in the page out of sight, on the row or on the field.
    const answers = new MutationObserver(() => {
      if (!allSaved()) return;
      answers.disconnect();
      gone();
    });
    answers.observe(layer.current, {
      attributeFilter: ["data-saved", "data-text-saved", "value"],
      subtree: true,
    });
    return () => answers.disconnect();
  }, []);
  return useMemo(
    () => ({ layerProps: { ref: layer, onFocusCapture, onInputCapture }, leave }),
    [onFocusCapture, onInputCapture, leave],
  );
}

const holdNothing = () => () => undefined;

/** Dialogs that close with the page they were opened from, and open again with it. */
export function useDialogsOf(open: boolean): DialogPresence {
  return useMemo(() => ({ open, keep: true, hold: holdNothing }), [open]);
}
