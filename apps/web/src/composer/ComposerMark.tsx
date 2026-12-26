import { useLayoutEffect, useRef, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * Puts the keyboard on the plus of the composer `place` stands in, unless the
 * keyboard has already gone somewhere: what the plus turned on was turned off,
 * and its mark left the strip with the focus on it.
 */
export function returnFocusToPlus(place: Element | null | undefined): void {
  const at = document.activeElement;
  if (at !== null && at !== document.body) return;
  place?.querySelector<HTMLElement>(".composer-field__attach button")?.focus();
}

/**
 * One quiet control in the strip under the message field: a glyph and a name.
 * Where the strip is too narrow for the name the glyph stands alone, so the
 * accessible name and the tooltip always say it in full.
 */
export function ComposerMark(props: {
  readonly icon: ReactNode;
  /** The words on the strip. */
  readonly name: string;
  /** What a press does, when the words on the strip do not say it. */
  readonly label?: string | undefined;
  readonly title?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** What is on can no longer be reached (a desktop that has ended). */
  readonly failed?: boolean | undefined;
  /** It names where the thread runs: its words outlast the other marks'. */
  readonly place?: boolean | undefined;
  readonly onPress: (opener: HTMLElement) => void;
}) {
  const label = props.label ?? props.name;
  const button = useRef<HTMLButtonElement>(null);
  // A press may end what is on, at once or when the host has answered. The
  // mark then leaves the strip, and the keyboard with it unless it is moved.
  useLayoutEffect(() => {
    const mark = button.current;
    return () => {
      if (mark === null || document.activeElement !== mark) return;
      const composer = mark.closest(".composer");
      // Turning tools on draws another composer in this one's place.
      const around = mark.closest("[data-workspace-pane-id]") ?? document.body;
      requestAnimationFrame(() =>
        returnFocusToPlus(composer?.isConnected === true ? composer : around),
      );
    };
  }, []);
  return (
    <OctantButton
      aria-label={label}
      className="composer-mark window-no-drag"
      disabled={props.disabled === true}
      {...(props.failed === true ? { "data-failed": "true" } : {})}
      {...(props.place === true ? { "data-place": "true" } : {})}
      onClick={(event) => props.onPress(event.currentTarget)}
      ref={button}
      size="sm"
      title={props.title ?? label}
      type="button"
      // The strip draws a place's fill and focus edge round what is seen of it.
      variant={props.place === true ? "bare" : "ghost"}
    >
      {props.icon}
      <span className="composer-mark__name">{props.name}</span>
    </OctantButton>
  );
}
