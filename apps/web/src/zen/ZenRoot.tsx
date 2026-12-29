import { matchKeybinding } from "@octant/domain";
import { useEffect, useRef, type ReactNode } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { ZenThreadReferences } from "./ZenThreadReferences";

export interface ZenRootProps {
  readonly active: boolean;
  readonly children: ReactNode;
  /** False when the Zen plugin is off: its chords stay with the window. */
  readonly enabled?: boolean;
  /** Step one space along this window's switcher, wrapping at both ends. */
  readonly onCycleSpace?: (step: 1 | -1) => void;
  readonly onExit: () => void;
  readonly onToggle: () => void;
  readonly zen: ReactNode;
}

function isEditableTarget(target: EventTarget | null): boolean {
  // A surface that handles its own keys (Browser drawing's undo and redo, on an
  // SVG) is treated like a text field: a chord there is its own, not Zen's.
  if (target instanceof Element && target.closest("[data-owns-chords]") !== null) return true;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.closest('[role="textbox"]') !== null
  );
}

export function ZenRoot(props: ZenRootProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasActiveRef = useRef(props.active);
  const { keybindings } = useKeybindings();

  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = props.active;
    if (!wasActive && props.active) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      surfaceRef.current?.focus();
    } else if (wasActive && !props.active) {
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      if (target !== null && target.isConnected) target.focus();
    }
  }, [props.active]);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      // A page's own command may be saved on Zen's chord. It answers first and
      // marks the key as handled; without this the key also opened Zen. Inside
      // Zen no page is in front, and a focused card marks the arrows it uses.
      if (props.enabled === false || (event.defaultPrevented && !props.active)) return;
      // A text field keeps its own chords whether or not Zen is showing: while
      // this was guarded only with Zen active, a chord pressed in the composer
      // threw the window into Zen.
      if (isEditableTarget(event.target)) return;
      const action = matchKeybinding(keybindings, event, isApplePlatform());
      if (action === "zen-mode") {
        event.preventDefault();
        props.onToggle();
        return;
      }
      // Cycling only means anything while the focus zone is the surface; off
      // it the chord belongs to whatever the window is actually showing.
      if (!props.active) return;
      if (action !== "zen-next-space" && action !== "zen-previous-space") return;
      event.preventDefault();
      props.onCycleSpace?.(action === "zen-next-space" ? 1 : -1);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings, props]);

  return (
    <div className={`zen-root${props.active ? " zen-root--active" : ""}`}>
      <div
        aria-hidden={props.active ? true : undefined}
        className={`zen-root__shell${props.active ? " zen-root__shell--hidden" : ""}`}
        inert={props.active || undefined}
        ref={shellRef}
      >
        {props.children}
      </div>
      {props.active ? (
        <div
          className="zen-root__surface"
          data-testid="zen-root-surface"
          ref={surfaceRef}
          tabIndex={-1}
        >
          <ZenThreadReferences onLeave={props.onExit}>{props.zen}</ZenThreadReferences>
        </div>
      ) : null}
    </div>
  );
}
