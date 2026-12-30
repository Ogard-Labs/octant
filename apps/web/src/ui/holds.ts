import { useCallback } from "react";

/**
 * Marks a place that other parts draw into, or whose own component cannot tell
 * whether what it was handed draws anything: `data-holds` is `something` or
 * `nothing`. Give it to the element as its `ref`.
 *
 * A style beside the place asks about the mark, `:has(> [data-holds="nothing"])`,
 * and never `:has(:empty)`. Any text that changes anywhere can change that
 * answer, so the browser looked again at every part of the window a `:has()`
 * reaches for each key a person typed, 8 to 13 ms at a time.
 */
export function markHolds(place: HTMLElement | null): (() => void) | undefined {
  if (place === null) return undefined;
  const read = () => {
    const holds = place.matches(":empty") ? "nothing" : "something";
    if (place.dataset["holds"] !== holds) place.dataset["holds"] = holds;
  };
  read();
  if (typeof MutationObserver === "undefined") return undefined;
  const observer = new MutationObserver(read);
  observer.observe(place, { childList: true });
  return () => observer.disconnect();
}

/** The same mark on a place whose element its owner also keeps, for a portal to draw into. */
export function useMarkedPlace<Place extends HTMLElement>(keep: (place: Place | null) => void) {
  return useCallback(
    (place: Place | null) => {
      keep(place);
      const unmark = markHolds(place);
      return () => {
        unmark?.();
        keep(null);
      };
    },
    [keep],
  );
}
