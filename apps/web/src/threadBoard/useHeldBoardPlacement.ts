import { useState, type PointerEvent } from "react";

/** The card slots a hold pins to their height, in the column and list layouts. */
// A virtualized group's spacer items stand in for rows not drawn; pinning one
// would hold the list at the height it had before the pointer scrolled it.
const CARD_SLOTS =
  ":is(.board-col-body, .code-board__list-cards, .issuelist) > li:not([data-board-spacer])";

interface HeldCard {
  readonly threadId: unknown;
}

interface HeldColumn<TCard extends HeldCard> {
  readonly key: string;
  readonly cards: ReadonlyArray<TCard>;
}

/**
 * While a pointer rests on the board, every card keeps the column and slot it
 * had when the pointer arrived. Answering a card changes what the host reports
 * about it at once, and a column that re-sorts under the pointer slides the
 * next card beneath the cursor, so the click meant for its Deny lands on
 * whatever moved there.
 *
 * Only placement is held. Each held slot shows the newest card the host sent,
 * so status lines, request rows, and buttons stay live. A card the host no
 * longer lists keeps its slot with its last content, and a card it newly lists
 * joins the end of its column, so nothing already on screen shifts. Leaving the
 * board applies the host's placement. A card the person settled here is the
 * exception: they sent it away, so it goes as soon as the host stops listing it.
 *
 * Each slot also keeps at least the height it had when the pointer arrived:
 * an answered card loses its request row on the next read, and a card that
 * shrinks pulls the one below it up under the cursor just as a re-sort does
 * (seen live: the next card rose 84px after an Approve).
 *
 * Touch has no hover, so the hold never starts for it and the board behaves as
 * the host reports. Keyboard users never point, so the same holds for them.
 */
export function useHeldBoardPlacement<TCard extends HeldCard, TColumn extends HeldColumn<TCard>>(
  columns: ReadonlyArray<TColumn>,
  settledHere?: ReadonlySet<string>,
): {
  readonly columns: ReadonlyArray<TColumn>;
  readonly pointerHandlers: {
    readonly onPointerEnter: (event: PointerEvent) => void;
    readonly onPointerLeave: (event: PointerEvent) => void;
  };
} {
  const [held, setHeld] = useState<ReadonlyArray<TColumn> | undefined>(undefined);
  return {
    columns: held === undefined ? columns : holdPlacement(held, columns, settledHere),
    pointerHandlers: {
      onPointerEnter: (event) => {
        if (event.pointerType === "touch") return;
        pinSlotHeights(event.currentTarget);
        setHeld((current) => current ?? columns);
      },
      onPointerLeave: (event) => {
        releaseSlotHeights(event.currentTarget);
        setHeld(undefined);
      },
    },
  };
}

function holdPlacement<TCard extends HeldCard, TColumn extends HeldColumn<TCard>>(
  held: ReadonlyArray<TColumn>,
  live: ReadonlyArray<TColumn>,
  settledHere: ReadonlySet<string> | undefined,
): ReadonlyArray<TColumn> {
  const newest = new Map<string, TCard>();
  for (const column of live) {
    for (const card of column.cards) newest.set(String(card.threadId), card);
  }
  const heldIds = new Set(
    held.flatMap((column) => column.cards.map((card) => String(card.threadId))),
  );
  const arrivals = (key: string): ReadonlyArray<TCard> =>
    (live.find((column) => column.key === key)?.cards ?? []).filter(
      (card) => !heldIds.has(String(card.threadId)),
    );
  const placed = held.map((column) => ({
    ...column,
    cards: [
      ...column.cards.flatMap((card) => {
        const id = String(card.threadId);
        const shown = newest.get(id) ?? (settledHere?.has(id) === true ? undefined : card);
        return shown === undefined ? [] : [shown];
      }),
      ...arrivals(column.key),
    ],
  }));
  // A column the pointer never saw is shown as the host reports it.
  const unseen = live
    .filter((column) => !held.some((candidate) => candidate.key === column.key))
    .map((column) => ({
      ...column,
      cards: column.cards.filter((card) => !heldIds.has(String(card.threadId))),
    }));
  return [...placed, ...unseen];
}

// The slots carry no React style of their own, so setting it here is never
// overwritten by a render and is cleared exactly when the hold ends.
function pinSlotHeights(board: EventTarget): void {
  if (!(board instanceof HTMLElement)) return;
  for (const slot of board.querySelectorAll<HTMLElement>(CARD_SLOTS)) {
    if (slot.style.minHeight === "") slot.style.minHeight = `${String(slot.offsetHeight)}px`;
  }
}

function releaseSlotHeights(board: EventTarget): void {
  if (!(board instanceof HTMLElement)) return;
  for (const slot of board.querySelectorAll<HTMLElement>(CARD_SLOTS)) {
    slot.style.minHeight = "";
  }
}
