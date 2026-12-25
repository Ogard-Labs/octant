import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** What a dialog reads from the presence it is rendered inside. */
export interface DialogPresence {
  /** False once the feature has stopped rendering the dialog: it should leave. */
  readonly open: boolean;
  /**
   * True where the page under the dialog may be put away and come back: a
   * dialog closed with it stays mounted out of sight, with what was typed.
   */
  readonly keep?: boolean;
  /** Keeps the dialog's content mounted until the returned release is called. */
  readonly hold: () => () => void;
}

const releaseNothing = (): void => undefined;

/** Outside a presence a dialog is as open as its own `open` says, and nothing holds it. */
export const DialogPresenceContext = createContext<DialogPresence>({
  open: true,
  hold: () => releaseNothing,
});

function isRendered(children: ReactNode): boolean {
  if (children === null || children === undefined || typeof children === "boolean") return false;
  if (Array.isArray(children)) return children.some(isRendered);
  return true;
}

/**
 * Lets a dialog that a feature renders only while it is open leave with the
 * overlay motion instead of vanishing.
 *
 * The library plays a dialog's exit only while the dialog stays mounted and is
 * told it has closed; a feature that stops rendering its dialog takes it out of
 * the document in the same frame. Wrapped here, the last thing the feature
 * rendered stays mounted, the dialog inside is told it has closed, and the
 * content is dropped when the library reports the exit finished. What stays is
 * the element the feature last rendered, so a confirmation keeps the name it
 * was asking about after the feature has cleared the state that name came from.
 *
 * Each opening is still a dialog of its own, as it was when closing unmounted
 * it: a feature that renders a dialog again while the last one is leaving gets
 * a fresh one, and the one that was leaving goes at once, so nothing a person
 * typed into the first is found in the second.
 *
 * A feature that renders nothing dialog-shaped here, or whose dialog was
 * already closed, holds nothing and is dropped at once. A presence inside a
 * dialog that is itself leaving leaves with it, and holds it until both are
 * gone, so a dialog opened from a dialog never outlives the one under it.
 */
export function OctantDialogPresence(props: { readonly children: ReactNode }) {
  const outer = useContext(DialogPresenceContext);
  const rendered = isRendered(props.children);
  const latestRendered = useRef<ReactNode>(null);
  if (rendered) latestRendered.current = props.children;
  const [leaving, setLeaving] = useState<ReactNode>(null);
  const [holds, setHolds] = useState(0);
  const [wasRendered, setWasRendered] = useState(rendered);
  const [opening, setOpening] = useState(0);
  if (wasRendered !== rendered) {
    setWasRendered(rendered);
    if (rendered) {
      setOpening((count) => count + 1);
      if (leaving !== null) setLeaving(null);
    } else if (holds > 0) {
      setLeaving(latestRendered.current);
    } else if (leaving !== null) {
      setLeaving(null);
    }
  } else if (!rendered && leaving !== null && holds === 0) {
    setLeaving(null);
  }

  const holdOuter = outer.hold;
  const hold = useCallback(() => {
    let released = false;
    const releaseOuter = holdOuter();
    setHolds((count) => count + 1);
    return () => {
      if (released) return;
      released = true;
      setHolds((count) => count - 1);
      releaseOuter();
    };
  }, [holdOuter]);
  const open = rendered && outer.open;
  const keep = rendered && outer.keep === true;
  const presence = useMemo<DialogPresence>(() => ({ open, keep, hold }), [open, keep, hold]);

  return (
    <DialogPresenceContext value={presence}>
      <Fragment key={opening}>{rendered ? props.children : leaving}</Fragment>
    </DialogPresenceContext>
  );
}
