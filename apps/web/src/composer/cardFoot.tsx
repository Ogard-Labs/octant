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
 * The two rows a thread's composer lends to the card that waits above it: the
 * note for a running lead and the message queue's line. While a card stands
 * in the stack above the composer they are the card's last rows, under its
 * answers, so the foot of a thread is two blocks (the card and the composer)
 * and not four (maintainer decision, 2026-12-18). With no card they stay in
 * the composer, where they always stood.
 */
export interface CardFootSlots {
  readonly note: HTMLElement;
  readonly queue: HTMLElement;
}

const CardFootContext = createContext<CardFootSlots | undefined>(undefined);

export const CardFootProvider = CardFootContext.Provider;

/** Draws its children in the waiting card's foot when one stands above, in place otherwise. */
export function InCardFoot(props: {
  readonly slot: keyof CardFootSlots;
  readonly children: ReactNode;
}) {
  const slots = useContext(CardFootContext);
  return slots === undefined ? props.children : createPortal(props.children, slots[props.slot]);
}

interface Tail {
  readonly element: HTMLElement;
  readonly slots: CardFootSlots;
}

function makeTail(): Tail | undefined {
  if (typeof document === "undefined") return undefined;
  const element = document.createElement("div");
  element.className = "ask-card__tail";
  const note = document.createElement("div");
  note.className = "ask-card__tail-note";
  const queue = document.createElement("div");
  queue.className = "ask-card__tail-queue";
  element.append(note, queue);
  return { element, slots: { note, queue } };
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
 */
export function useCardFoot(
  composer: RefObject<HTMLElement | null>,
  enabled: boolean,
): CardFootSlots | undefined {
  const [tail] = useState(makeTail);
  const [attached, setAttached] = useState(false);
  useLayoutEffect(() => {
    const frame = composer.current;
    if (!enabled || frame === null || tail === undefined) return;
    let stack: Element | null = frame.previousElementSibling;
    while (stack !== null && !stack.matches(".ask-stack")) stack = stack.previousElementSibling;
    if (stack === null) return;
    const found = stack;
    const place = () => {
      const card = shownCard(found);
      if (card === undefined) {
        tail.element.remove();
        setAttached(false);
        return;
      }
      if (tail.element.parentElement !== card) card.append(tail.element);
      setAttached(true);
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(found, {
      attributeFilter: ["hidden"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
      tail.element.remove();
      setAttached(false);
    };
  }, [composer, enabled, tail]);
  return attached ? tail?.slots : undefined;
}
