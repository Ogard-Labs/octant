import { useCallback, useMemo, useRef, type FormEvent, type RefObject } from "react";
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

/** What each field held when the change made in its row was last accepted. */
const accepted = new WeakMap<TextField, string>();

/** The change a person made in this row is kept, and so are the words it now holds. */
export function rememberSavedRow(row: Element): void {
  for (const field of row.querySelectorAll<TextField>("input, textarea")) {
    // A form in the row has a Save of its own, which this change was not.
    if (field.closest("form") === null) accepted.set(field, field.value);
  }
}

/**
 * Whether the words in a field are already kept: the row said Saved for them,
 * or the form that keeps showing what it saved marks itself with
 * `data-text-saved`. Unmarked words count as unsaved, so none are ever lost.
 */
function isSaved(field: TextField): boolean {
  return accepted.get(field) === field.value || field.closest('[data-text-saved="true"]') !== null;
}

/** Empties a field, telling React as typing would. */
function empty(field: TextField): void {
  const { prototype } =
    field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export interface TypedText {
  readonly layer: RefObject<HTMLDivElement | null>;
  /** Goes on the layer. A dialog a page opened is part of the page, wherever it stands. */
  readonly onInputCapture: (event: FormEvent) => void;
  /**
   * Asked as the person leaves what the layer holds: whether anything typed
   * there is not saved. The rest may then go. A secret among it is emptied.
   */
  readonly unsavedOnLeaving: () => boolean;
}

/** Text typed in a part of Settings, which outlives leaving it until it is saved. */
export function useTypedText(): TypedText {
  const layer = useRef<HTMLDivElement>(null);
  const typed = useRef(new Set<TextField>());
  const onInputCapture = useCallback((event: FormEvent) => {
    if (isTextField(event.target)) typed.current.add(event.target);
  }, []);
  const unsavedOnLeaving = useCallback(() => {
    // A field that saves as it loses focus is asked first: React hears no blur
    // from a field it takes down, so one that had been cleared kept its value.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && layer.current?.contains(focused) === true) focused.blur();
    const filled = [...typed.current].filter((field) => field.isConnected && field.value !== "");
    const unsaved = filled.filter((field) => !isSecret(field) && !isSaved(field));
    typed.current = new Set(unsaved);
    if (unsaved.length === 0) return false;
    for (const field of filled) if (isSecret(field)) empty(field);
    return true;
  }, []);
  return { layer, onInputCapture, unsavedOnLeaving };
}

const holdNothing = () => () => undefined;

/** Dialogs that close with the page they were opened from, and open again with it. */
export function useDialogsOf(open: boolean): DialogPresence {
  return useMemo(() => ({ open, keep: true, hold: holdNothing }), [open]);
}
