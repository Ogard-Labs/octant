/**
 * Whether the pointer stands where it last moved while a row slid under it: a
 * pin or a settle reordered the list, the list scrolled, a row arrived. The
 * browser then reports the pointer entering the row beneath it although it
 * never moved, and that row's hover card opened by itself. A card opens when
 * the pointer moves onto its row, so the rows hold their cards while this is
 * true; the next real movement, or a key, clears it.
 *
 * Only the person's own input counts: a synthetic event carries no real
 * position.
 */
let at = "";
let still = false;
const listeners = new Set<() => void>();

function settle(next: boolean): void {
  if (next === still) return;
  still = next;
  for (const listener of listeners) listener();
}

/** One pointer event at a position: `mouseover` when it reached something new. */
export function notePointer(type: string, x: number, y: number): void {
  const next = `${String(x)},${String(y)}`;
  settle(next === at && (type === "mouseover" || still));
  at = next;
}

function onInput(event: Event): void {
  if (!event.isTrusted) return;
  if (event instanceof MouseEvent) notePointer(event.type, event.clientX, event.clientY);
  else settle(false);
}

export function watchPointerRest(listener: () => void): () => void {
  // The same listener added twice is added once, so each row may ask. They
  // stay when the last row leaves: the pointer's place has to be known before
  // the next row arrives under it.
  for (const type of ["mouseover", "mousemove", "keydown"]) {
    document.addEventListener(type, onInput, true);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const pointerAtRest = (): boolean => still;
