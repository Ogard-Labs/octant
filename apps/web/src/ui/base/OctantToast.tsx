import { useEffect, useRef, useState, type FocusEvent } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "../icons";
import { OctantButton, OctantIconButton } from "./OctantButton";

export interface OctantToastAction {
  readonly label: string;
  readonly onSelect: () => void;
  /** An action that acts where the person is, such as Undo, draws no leave-arrow. */
  readonly inPlace?: boolean;
}

export interface OctantToastProps {
  readonly title: string;
  readonly detail: string;
  readonly tone?: "neutral" | "success" | "warning" | "danger";
  readonly action?: OctantToastAction | ReadonlyArray<OctantToastAction>;
  readonly onDismiss: () => void;
  /**
   * A notice that only reports something done leaves by itself after this
   * long, as if dismissed. It stays while the pointer or the keyboard is on
   * it, and a notice the person must act on never sets it. A notice that
   * stayed until dismissed stood over the top of the pane under it for as long
   * as the person did not go and close it.
   */
  readonly leavesAfterMs?: number;
  /**
   * A notice that stands for as long as a condition does (a lost connection, an
   * offer waiting on the person). A native Browser page leaves the window only
   * where such a notice stands over it, and the window-wide overlay report to
   * the desktop host does not count it.
   */
  readonly lasting?: boolean;
  /**
   * A notice about the computer, not about what the person just did: it waits
   * out of sight while a dialog or a sheet is open, and stands again once that
   * closes. Over a dialog it covered the question the person was answering.
   */
  readonly waitsForDialog?: boolean;
}

const OPEN_DIALOG = ".octant-dialog__backdrop, .octant-sheet__backdrop";

export function OctantToast({
  title,
  detail,
  tone = "neutral",
  action,
  onDismiss,
  leavesAfterMs,
  lasting,
  waitsForDialog = false,
}: OctantToastProps) {
  // The pointer and the keyboard each hold the notice. As one flag, the
  // pointer leaving let go of a notice the keyboard was still on.
  const [pointerOn, setPointerOn] = useState(false);
  const [focusOn, setFocusOn] = useState(false);
  const held = pointerOn || focusOn;
  const actions: ReadonlyArray<OctantToastAction> =
    action === undefined ? [] : "label" in action ? [action] : action;
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (leavesAfterMs === undefined || held) return;
    let timer: number;
    const start = () => {
      timer = window.setTimeout(() => {
        // Its time is time in sight: one that waited behind a dialog starts over.
        if (waitsForDialog && document.querySelector(OPEN_DIALOG) !== null) start();
        else dismiss.current();
      }, leavesAfterMs);
    };
    start();
    return () => window.clearTimeout(timer);
  }, [held, leavesAfterMs, waitsForDialog]);
  const hold =
    leavesAfterMs === undefined
      ? {}
      : {
          onBlur: (event: FocusEvent<HTMLDivElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocusOn(false);
          },
          onFocus: () => setFocusOn(true),
          onPointerEnter: () => setPointerOn(true),
          onPointerLeave: () => setPointerOn(false),
        };
  const Icon =
    tone === "success"
      ? CircleCheck
      : tone === "warning"
        ? CircleAlert
        : tone === "danger"
          ? TriangleAlert
          : Info;
  // One action stands at the end of the title's line, before Dismiss, as one
  // 24px button, so it keeps its place whatever the words' length and the
  // words keep the notice's width under it. Inline after the words, Undo read
  // as a dotted abbreviation and moved with a thread's name. Several stand in
  // a row under the words, where long labels have room.
  const buttons = actions.map((entry) => (
    <OctantButton
      className="toast__action"
      key={entry.label}
      onClick={entry.onSelect}
      size="sm"
      type="button"
      variant="secondary"
    >
      <span className="truncate">{entry.label}</span>
      {entry.inPlace === true ? null : <span aria-hidden="true">↗</span>}
    </OctantButton>
  ));
  return (
    <div
      className="toast"
      data-lasting={lasting === true ? "true" : undefined}
      data-tone={tone}
      data-waits-for-dialog={waitsForDialog ? "true" : undefined}
      role={tone === "danger" ? "alert" : "status"}
      {...hold}
    >
      <Icon aria-hidden="true" className="toast__icon" size={16} />
      <div className="toast__content">
        <strong className="toast-title">{title}</strong>
        <p>{detail}</p>
        {buttons.length > 1 ? <div className="toast__actions">{buttons}</div> : buttons}
      </div>
      <OctantIconButton
        className="toast__dismiss"
        label="Dismiss notification"
        onClick={onDismiss}
        size="icon-sm"
        type="button"
      >
        <X aria-hidden="true" size={16} />
      </OctantIconButton>
    </div>
  );
}
