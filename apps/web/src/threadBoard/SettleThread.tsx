import "./settle-thread.css";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { CircleCheck } from "../ui/icons";

/**
 * Settles one thread as its sidebar row does and says whether the host took
 * it; `onUndone` hears that its Undo was taken too. A refusal and the Undo
 * show where every thread's do.
 */
export type SettleThreadCommand = (onUndone: () => void) => Promise<boolean>;

/**
 * The Settle of a thread a page lists as finished, or none where its sidebar
 * row offers none. A Chat thread is never finished, so it is never asked for.
 */
export type SettleListed = (thread: {
  readonly mode: "code" | "work";
  readonly threadId: string;
}) => SettleThreadCommand | undefined;

/**
 * Settle on a finished thread's card or row: a button beside what the thread
 * says, and the same word in its right-click menu. Pressed, it stays and does
 * nothing more until the row leaves, the host refuses, or Undo brings the
 * thread back, so nothing moves under the person before the list does.
 */
export function SettleThread(props: {
  /** Names the thread for a screen reader; the button itself says Settle. */
  readonly title: string;
  readonly onSettle: SettleThreadCommand | undefined;
  /** Asks the host for the list again: the thread left it, or came back. */
  readonly onListChanged: () => void;
  readonly onOpenThread: (() => void) | undefined;
  /** Draws the card or row, with the button where its layout has room for it. */
  readonly children: (button: ReactNode) => ReactNode;
}) {
  const { onListChanged, onOpenThread, onSettle } = props;
  const [settling, setSettling] = useState(false);

  const settle = () => {
    if (settling || onSettle === undefined) return;
    setSettling(true);
    void onSettle(() => {
      setSettling(false);
      onListChanged();
    }).then((accepted) => {
      if (accepted) onListChanged();
      else setSettling(false);
    });
  };
  const offered = settling || onSettle !== undefined;
  return (
    <OctantContextMenu
      items={
        offered
          ? [
              ...(onOpenThread === undefined ? [] : [{ label: "Open thread", value: "open" }]),
              {
                description: "Put away under Settled",
                disabled: settling,
                icon: <CircleCheck aria-hidden="true" size={16} />,
                label: "Settle",
                value: "settle",
              },
            ]
          : []
      }
      onValueChange={(value) => {
        if (value === "open") onOpenThread?.();
        if (value === "settle") settle();
      }}
      triggerClassName="settle-thread-row"
    >
      {props.children(
        offered ? <SettleButton onPress={settle} settling={settling} title={props.title} /> : null,
      )}
    </OctantContextMenu>
  );
}

function SettleButton(props: {
  readonly title: string;
  readonly settling: boolean;
  readonly onPress: () => void;
}) {
  const { settling } = props;
  const button = useRef<HTMLButtonElement>(null);
  // It goes with its row, and alone once the thread turns out to run. A cleanup
  // of its own runs while it still stands, so it knows whether it had the focus.
  useLayoutEffect(() => {
    const here = button.current;
    if (here === null) return;
    return () => {
      if (settling || document.activeElement === here) moveFocusOn(here);
    };
  }, [settling]);
  return (
    // Pressed again while it settles it does nothing, rather than turning
    // off: a disabled button drops the focus the press put on it.
    <OctantButton
      aria-busy={settling}
      aria-disabled={settling}
      aria-label={`Settle: ${props.title}`}
      className="settle-thread"
      onClick={(event) => {
        // The next row takes the place of the one that left, so the second
        // click of a double click would settle a thread nobody chose.
        if (event.detail <= 1) props.onPress();
      }}
      ref={button}
      size="sm"
      type="button"
      variant="outline"
    >
      {settling ? <OctantSpinner /> : <CircleCheck aria-hidden="true" size={16} />}
      Settle
    </OctantButton>
  );
}

/**
 * A Settle that goes takes the focus it held with it, so the focus goes to its
 * row while that stands, else to the next row, else the one before, else the
 * list's heading, else the page's title: never to the page's body. The places
 * are found while the button still stands, and one is used once the list is
 * drawn without it. Focus the person has put elsewhere meanwhile stays there.
 */
function moveFocusOn(from: HTMLElement): void {
  const row = from.closest("li");
  const places = [
    row?.querySelector("button"),
    ...rowsFrom(row, "nextElementSibling"),
    ...rowsFrom(row, "previousElementSibling"),
    from.closest("section")?.querySelector("h2"),
    from.closest(".surface")?.querySelector("h1"),
  ];
  queueMicrotask(() => {
    if (from.isConnected) return;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const place = places.find((candidate) => candidate?.isConnected === true);
    if (place === null || place === undefined) return;
    if (place.tabIndex < 0) place.setAttribute("tabindex", "-1");
    place.focus();
  });
}

/** Each row's own first button, in order away from `row`; a row that only holds space has none. */
function rowsFrom(
  row: HTMLElement | null,
  direction: "nextElementSibling" | "previousElementSibling",
): ReadonlyArray<HTMLElement> {
  const buttons: HTMLElement[] = [];
  for (let at = row?.[direction] ?? null; at !== null; at = at[direction]) {
    const button = at.querySelector("button");
    if (button !== null) buttons.push(button);
  }
  return buttons;
}
