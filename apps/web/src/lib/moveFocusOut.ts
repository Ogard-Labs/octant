const TABBABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable=""], [contenteditable="true"], [tabindex]';

function tabbable(candidate: HTMLElement): boolean {
  if (candidate.tabIndex < 0) return false;
  if (candidate.matches(":disabled")) return false;
  if (candidate.closest("[inert], [hidden]") !== null) return false;
  return typeof candidate.checkVisibility === "function" ? candidate.checkVisibility() : true;
}

/**
 * Moves keyboard focus to the control after (or before) an embedded surface
 * (terminal, editor, remote browser, or host display) in document order,
 * wrapping at the ends.
 *
 * The surface's own descendants are skipped so "next" or "previous" never lands
 * back inside the surface that was just left. With no other control on the
 * page, focus is released rather than kept: leaving was the request.
 */
export function moveFocusOut(container: HTMLElement, direction: "next" | "previous"): void {
  const others = [...container.ownerDocument.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (candidate) => !container.contains(candidate) && tabbable(candidate),
  );
  const following = others.filter(
    (candidate) => container.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  const preceding = others.filter(
    (candidate) => container.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_PRECEDING,
  );
  const target =
    direction === "next"
      ? (following[0] ?? preceding[0])
      : (preceding[preceding.length - 1] ?? following[following.length - 1]);
  if (target === undefined) {
    const active = container.ownerDocument.activeElement;
    if (active instanceof HTMLElement) active.blur();
    return;
  }
  target.focus();
}
