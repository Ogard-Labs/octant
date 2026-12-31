import { createContext, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { afterPress, useAfterPress } from "../lib/afterPress";
import { motionMilliseconds, prefersReducedMotion } from "../lib/reducedMotion";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { Paperclip } from "../ui/icons";
import "./composer-rest.css";

/**
 * Given by a pane of a split while the person is in another one: the message box
 * in it is one line (DESIGN.md, Composer row). Absent, the box is whole.
 */
export interface ComposerRest {
  /** Whose mark ends the line; absent while provider marks are off. */
  readonly provider?: { readonly displayName: string; readonly driverKind: string } | undefined;
}

export const ComposerRestContext = createContext<ComposerRest | undefined>(undefined);

/** The line's own height, as composer-rest.css draws it. */
const LINE_HEIGHT = 40;

/** On the pane, not the box: the transcript beside the box reads it. */
const REST_ROOM = "--oct-composer-rest-room";

/**
 * Whether the message box is one line now. It is whole while its pane is the one
 * in use or something in it has the focus, and it changes only once a press has
 * ended. The box opens upwards from its foot. The words over it keep their
 * place, since the transcript's own foot takes the room the box gives up, and
 * the cards and pills that stand on the box rise and settle with it.
 */
export function useComposerRest(
  frame: RefObject<HTMLElement | null>,
  box: RefObject<HTMLElement | null>,
  mayRest: boolean,
) {
  const [within, setWithin] = useState(false);
  const whole = useRef<number>(undefined);
  const drawn = useRef(false);
  const pane = useRef<HTMLElement | null>(null);
  const resting = useAfterPress(mayRest && !within, (next) => {
    if (!next) return;
    whole.current = box.current?.offsetHeight;
    // The room comes first. Taken after the box had shrunk, the browser would
    // already have scrolled a thread at its end down into the new room.
    giveRoom(frame.current, (whole.current ?? LINE_HEIGHT) - LINE_HEIGHT);
  });
  // Another pane can be chosen from the keyboard while the prompt keeps the focus.
  useLayoutEffect(() => {
    if (!mayRest) return;
    setWithin(frame.current?.contains(document.activeElement) === true);
  }, [frame, mayRest]);
  useLayoutEffect(() => {
    const composer = frame.current;
    const surface = box.current;
    const first = !drawn.current;
    drawn.current = true;
    if (composer === null || surface === null) return;
    pane.current = composer.parentElement;
    if (resting) {
      const prompt = surface.querySelector<HTMLElement>(".composer-input");
      if (prompt !== null) prompt.scrollTop = 0;
      if (first) {
        // Never drawn whole: ask what it would be before anything is painted.
        composer.removeAttribute("data-resting");
        whole.current = surface.offsetHeight;
        composer.setAttribute("data-resting", "true");
      }
      const room = (whole.current ?? 0) - surface.offsetHeight;
      giveRoom(composer, room);
      if (!first) settle(composer, -room);
      return;
    }
    if (first) return;
    giveRoom(composer, 0);
    settle(composer, surface.offsetHeight - LINE_HEIGHT);
  }, [box, frame, resting]);
  // The room stands on the pane, which can outlive this box.
  useLayoutEffect(() => () => void pane.current?.style.removeProperty(REST_ROOM), []);
  return {
    resting,
    onFocus: () => {
      if (mayRest) setWithin(true);
    },
    onBlur: (next: EventTarget | null) => {
      if (mayRest && !(next instanceof Node && frame.current?.contains(next) === true))
        setWithin(false);
    },
  } as const;
}

/** The room the box gives up, which the transcript over it keeps at its own foot. */
function giveRoom(composer: HTMLElement | null, room: number): void {
  const thread = composer?.parentElement;
  if (thread === null || thread === undefined) return;
  if (room > 0) thread.style.setProperty(REST_ROOM, `${String(room)}px`);
  else thread.style.removeProperty(REST_ROOM);
}

/** Moves the box, and whatever stands on it, to its new place from where it stood. */
function settle(composer: HTMLElement, from: number): void {
  if (from === 0 || typeof composer.animate !== "function" || prefersReducedMotion()) return;
  const style = getComputedStyle(composer);
  const timing = {
    duration: motionMilliseconds(style.getPropertyValue("--oct-motion-base")),
    easing: style.getPropertyValue("--oct-ease-motion").trim() || "ease",
    composite: "add",
  } as const;
  for (
    let part: Element | null = composer;
    part !== null && !part.matches(".transcript-scroll, :has(> .transcript-scroll)");
    part = part.previousElementSibling
  ) {
    part.animate([{ translate: `0 ${String(from)}px` }, { translate: "0 0" }], timing);
  }
}

/** The end of the line: whether files wait with the draft, and whose thread it is. */
export function ComposerRestMarks(props: { readonly rest: ComposerRest }) {
  const { provider } = props.rest;
  return (
    <span aria-hidden="true" className="composer-rest">
      <span className="composer-rest__files">
        <Paperclip size={16} />
      </span>
      {provider === undefined ? null : (
        <ProviderGlyph displayName={provider.displayName} driverKind={provider.driverKind} />
      )}
    </span>
  );
}
