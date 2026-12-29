import type { ZenElementPayload, ZenGeometry } from "@octant/contracts/zen";
import { useEffect, useMemo, useState } from "react";
import { placeArrivals, standsWhole, type ZenHeldDesk } from "./zenGeometry";

/**
 * A desk's cards, with each one that arrives past this window's edge drawn
 * inside it (`placeArrivals`) and stored there, by the command a drag sends.
 *
 * The host is asked once for a card. Until it answers the card is drawn where it
 * is going, so the desk is never drawn fitted to the place it came with. A card
 * the host refuses to move stays where the host put it.
 */
export function useZenArrivals(
  elements: ReadonlyArray<ZenElementPayload>,
  desk: { readonly width: number; readonly height: number },
  wall: { readonly insetBottom: number },
  held: ZenHeldDesk | undefined,
  onStore: (element: ZenElementPayload) => void | Promise<void>,
): ReadonlyArray<ZenElementPayload> {
  // By card, the place the host is asked for, and none once it has answered.
  const [asked, setAsked] = useState<ReadonlyMap<string, ZenGeometry | undefined>>(() => new Map());
  const cards = useMemo(
    () =>
      elements.map((card) => {
        const place = asked.get(String(card.elementId));
        return place === undefined || standsWhole(card, desk) ? card : { ...card, geometry: place };
      }),
    [asked, desk, elements],
  );
  const arrivals = useMemo(
    () =>
      placeArrivals(cards, desk, wall, held).filter(
        ({ elementId }) => !asked.has(String(elementId)),
      ),
    [asked, cards, desk, held, wall],
  );
  useEffect(() => {
    for (const card of arrivals) {
      const draw = (place?: ZenGeometry) =>
        setAsked((places) => new Map(places).set(String(card.elementId), place));
      draw(card.geometry);
      const answer = onStore(card);
      if (answer === undefined) draw();
      else
        void answer.then(
          () => draw(),
          () => draw(),
        );
    }
  }, [arrivals, onStore]);
  return useMemo(
    () =>
      cards.map((card) => arrivals.find(({ elementId }) => elementId === card.elementId) ?? card),
    [arrivals, cards],
  );
}
