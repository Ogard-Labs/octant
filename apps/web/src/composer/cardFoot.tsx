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
 * the composer, where they always stood. A request folded to its line takes the
 * note with it, words and all, so the foot is one line; the queue is then the
 * composer's own pill again (maintainer decision, 2026-12-25).
 */
export interface CardFootSlots {
  readonly note: HTMLElement;
  /** Absent while the card is folded. */
  readonly queue?: HTMLElement;
}

const CardFootContext = createContext<CardFootSlots | undefined>(undefined);

export const CardFootProvider = CardFootContext.Provider;

/** Draws its children in the waiting card's foot when one stands above, in place otherwise. */
export function InCardFoot(props: {
  readonly slot: keyof CardFootSlots;
  readonly children: ReactNode;
}) {
  const slot = useContext(CardFootContext)?.[props.slot];
  return slot === undefined ? props.children : createPortal(props.children, slot);
}

/** Whether the note field is a row of the waiting card now, one folded to its line included. */
export function useNoteInCard(): boolean {
  return useContext(CardFootContext) !== undefined;
}

/** Whether the message queue's line is the waiting card's last row now. */
export function useQueueInCard(): boolean {
  return useContext(CardFootContext)?.queue !== undefined;
}

interface Tail {
  readonly element: HTMLElement;
  /** What a card that shows takes, and what one folded to its line takes. */
  readonly open: CardFootSlots;
  readonly folded: CardFootSlots;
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
  return { element, open: { note, queue }, folded: { note } };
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
): CardFootSlots | undefined {
  const [tail] = useState(makeTail);
  const [lent, setLent] = useState<CardFootSlots>();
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
      setLent(folded ? tail.folded : tail.open);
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
