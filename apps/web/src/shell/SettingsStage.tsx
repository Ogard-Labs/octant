import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { DialogPresenceContext, type DialogPresence } from "../ui/base/OctantDialogPresence";

export interface SettingsStageProps {
  readonly open: boolean;
  /** Draws Settings, asked only while it is open; `visit` counts the openings. */
  readonly children: (visit: number) => ReactNode;
}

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

/** Empties a field, telling React as typing would. */
function empty(field: TextField): void {
  const { prototype } =
    field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const holdNothing = () => () => undefined;

/** Dialogs that close with the page they were opened from, and open again with it. */
function useDialogsOf(open: boolean): DialogPresence {
  return useMemo(() => ({ open, keep: true, hold: holdNothing }), [open]);
}

const Covered = createContext(false);

/**
 * True where Settings stands over the caller. The threads' layer goes out of
 * sight as one; the side panel, the bottom panel and Environment's card stand
 * beside it, so each hides itself and keeps its tools and what was typed there.
 */
export function useBehindSettings(): boolean {
  return useContext(Covered);
}

/**
 * What Settings stands over. A dialog open there stood over Settings too, also
 * the one whose own link had opened it: it goes out of sight with the page it
 * belongs to, with what was typed in it, and is there again afterwards.
 */
export function BehindSettings(props: { readonly covered: boolean; readonly children: ReactNode }) {
  const dialogs = useDialogsOf(!props.covered);
  return (
    <Covered value={props.covered}>
      <DialogPresenceContext value={dialogs}>{props.children}</DialogPresenceContext>
    </Covered>
  );
}

/**
 * Settings' place in the window's stage, over the threads and beside the
 * sidebar.
 *
 * Leaving takes Settings down, so it opens again on what the host says now.
 * The exception is a form that still holds text the person typed: it is kept
 * out of sight exactly as it was, with the props it last had, until they come
 * back in this window. A secret typed there is not kept. A dialog stands in the
 * document and not in here, so it is told to close with Settings and to open
 * again with it.
 */
export function SettingsStage({ open, children }: SettingsStageProps) {
  const layer = useRef<HTMLDivElement>(null);
  const typed = useRef(new Set<TextField>());
  const drawn = useRef<ReactNode>(null);
  const [visit, setVisit] = useState(open ? 1 : 0);
  const [stage, setStage] = useState<"open" | "kept" | "gone">(open ? "open" : "gone");
  const dialogs = useDialogsOf(open);
  if (open && stage !== "open") {
    setStage("open");
    setVisit(visit + 1);
  }
  if (open) drawn.current = children(visit);
  useLayoutEffect(() => {
    if (open || drawn.current === null) return;
    // A field that saves as it loses focus is asked first: React hears no blur
    // from a field it takes down, so one that had been cleared kept its value.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && layer.current?.contains(focused) === true) focused.blur();
    const filled = [...typed.current].filter((field) => field.isConnected && field.value !== "");
    const unsaved = filled.filter((field) => !isSecret(field));
    typed.current = new Set(unsaved);
    if (unsaved.length === 0) {
      drawn.current = null;
      setStage("gone");
      return;
    }
    for (const field of filled) if (isSecret(field)) empty(field);
    setStage("kept");
  }, [open]);
  if (!open && stage === "gone") return null;
  return (
    <div
      className="settings-layer"
      hidden={!open}
      ref={layer}
      // A dialog a page opened is part of the page, wherever it stands.
      onInputCapture={(event: FormEvent) => {
        if (isTextField(event.target)) typed.current.add(event.target);
      }}
    >
      <DialogPresenceContext value={dialogs}>{drawn.current}</DialogPresenceContext>
    </div>
  );
}
