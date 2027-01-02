import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

/**
 * The row a thread's composer lends to the card that waits above it: the note
 * for a running lead. While a card stands in the stack above the composer the
 * note is the card's last row, under its answers, so a person meets one field
 * there and not two. With no card it is a pill of the composer's. A request
 * folded to its line takes the note with it, words and all.
 */
const CardFootContext = createContext<HTMLElement | undefined>(undefined);

export const CardFootProvider = CardFootContext.Provider;

/** Draws its children in the waiting card's foot when one stands above, in place otherwise. */
export function InCardFoot(props: { readonly children: ReactNode }) {
  const slot = useContext(CardFootContext);
  return slot === undefined ? props.children : createPortal(props.children, slot);
}

/** Whether the note field is a row of the waiting card now, one folded to its line included. */
export function useNoteInCard(): boolean {
  return useContext(CardFootContext) !== undefined;
}

interface Tail {
  readonly element: HTMLElement;
  readonly note: HTMLElement;
}

function makeTail(): Tail | undefined {
  if (typeof document === "undefined") return undefined;
  const element = document.createElement("div");
  element.className = "ask-card__tail";
  const note = document.createElement("div");
  note.className = "ask-card__tail-note";
  element.append(note);
  return { element, note };
}

/** The card the person reads now: shown, and not a card inside another card. */
function shownCard(stack: Element): HTMLElement | undefined {
  for (const card of stack.querySelectorAll<HTMLElement>(".ask-card")) {
    if (card.hidden || card.parentElement?.closest(".ask-card") != null) continue;
    return card;
  }
  return undefined;
}

/**
 * Finds the stack of cards standing above `composer` (an earlier sibling) and
 * keeps one tail inside its shown card, moving it as the shown card changes.
 * The tail is this composer's own element, so what is drawn into it keeps its
 * state when the card it sits in changes; the card's own content never moves.
 * While the person has the request folded, the tail stays in its hidden card.
 */
export function useCardFoot(
  composer: RefObject<HTMLElement | null>,
  enabled: boolean,
): HTMLElement | undefined {
  const [tail] = useState(makeTail);
  const [lent, setLent] = useState<HTMLElement>();
  useLayoutEffect(() => {
    const frame = composer.current;
    if (!enabled || frame === null || tail === undefined) return;
    let stack: Element | null = frame.previousElementSibling;
    while (stack !== null && !stack.matches(".ask-stack")) stack = stack.previousElementSibling;
    if (stack === null) return;
    const found = stack;
    const place = () => {
      const folded = found.matches("[data-folded]");
      const card = folded
        ? (tail.element.closest<HTMLElement>(".ask-stack .ask-card") ??
          found.querySelector<HTMLElement>(".ask-card"))
        : shownCard(found);
      if (card === null || card === undefined) {
        tail.element.remove();
        setLent(undefined);
        return;
      }
      if (tail.element.parentElement !== card) card.append(tail.element);
      setLent(tail.note);
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(found, {
      attributeFilter: ["hidden", "data-folded"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
      tail.element.remove();
      setLent(undefined);
    };
  }, [composer, enabled, tail]);
  return lent;
}
