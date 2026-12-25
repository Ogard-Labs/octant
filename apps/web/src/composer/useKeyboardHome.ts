import { useLayoutEffect, useRef, type DOMAttributes } from "react";

type Handlers = Pick<
  DOMAttributes<HTMLElement>,
  "onBlur" | "onFocus" | "onKeyDownCapture" | "onPointerDownCapture"
>;

/**
 * Keeps the keyboard in the composer when the control it is on leaves: a
 * message put away, a thread restored, a file removed, a popover closed after
 * its button went. It goes to what still stands in `rest`, the one that took
 * its place first, else to the prompt. The handlers go on the part the controls
 * stand in, and hear a popover drawn from it too. Only the keyboard is moved:
 * after a press with a finger the prompt would bring up the phone's own keyboard.
 */
export function useKeyboardHome(rest?: string): Handlers {
  const held = useRef<{
    part?: Element;
    place: number;
    composer?: Element | null;
    keys: boolean;
  }>({ place: 0, keys: false });
  // Asked as each drawing of the part is replaced, the last one included.
  useLayoutEffect(() => () => {
    const { part, place, composer, keys } = held.current;
    if (part === undefined || !keys) return;
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (at !== null && at !== document.body) return;
      const left = part.isConnected ? standing(part, rest) : [];
      (
        left.at(place) ??
        left.at(-1) ??
        composer?.querySelector<HTMLElement>(".composer-input")
      )?.focus();
    });
  });
  return {
    onFocus: ({ currentTarget, target }) => {
      held.current.part = currentTarget;
      held.current.place = Math.max(0, standing(currentTarget, rest).indexOf(target));
      held.current.composer = currentTarget.closest(".composer");
    },
    onBlur: ({ target }) => {
      // A button held back while its answer is on the way loses the keyboard
      // without the person having moved it.
      if (!target.matches(":disabled")) delete held.current.part;
    },
    onKeyDownCapture: () => {
      held.current.keys = true;
    },
    onPointerDownCapture: () => {
      held.current.keys = false;
    },
  };
}

function standing(part: Element, rest: string | undefined): ReadonlyArray<HTMLElement> {
  return rest === undefined ? [] : [...part.querySelectorAll<HTMLElement>(rest)];
}
