/**
 * Faults of layout a compared picture lets through: one that is on both sides
 * makes no difference between them, and one that came with an accepted change
 * is on both sides from then on. Each is found by measuring the drawn page
 * instead, so no accepted picture can hide it.
 *
 * Three were found by eye in one review of the app (2026-12-17) on screens
 * whose pictures all passed: a Settings page that scrolled about 2,000px
 * sideways, a permission card squeezed to its heading above a long transcript,
 * and groups whose text sat flush against their own border. The fourth, a
 * sidebar as light as its page, changes too few colour values for a picture to
 * tell from drawing noise. The fifth, a card that took half the thread it
 * floated over, showed only in a thread of a few words, which no picture drew.
 * The sixth, a card past the edge of Zen's desk, showed only in a window
 * smaller than the one the desk was arranged in, and so did the seventh, a
 * request on that desk cut to a strip with its answers out of view.
 *
 * `findLayoutFaults` runs inside the page (the check hands it to
 * `page.evaluate`), so it reads nothing from this module's scope.
 */
export function findLayoutFaults(): ReadonlyArray<string> {
  const LIMIT = 10;
  /** A Settings page or a dialog: nothing in one scrolls sideways or runs past its edge. */
  const FRAMES = ".settings-view, [role='dialog'], [role='alertdialog']";
  /** Parts that scroll sideways on purpose: code, a wide table, a strip of tabs, an editor, a terminal. */
  const SIDEWAYS_BY_DESIGN =
    "pre, textarea, input, table, [role='tablist'], [role='grid'], [role='table'], .monaco-editor, .xterm";
  /** Text the border rule does not read: drawn by an editor, a terminal or a picture, or set on a border on purpose. */
  const UNREAD_TEXT = ".monaco-editor, .xterm, svg, select, legend, [contenteditable='true']";
  /** How close text may come to a vertical edge, and to a horizontal one, before it touches. */
  const SIDE_ROOM = 2;
  const LINE_ROOM = 1;
  /** The share of its pane the stack of asking cards may take before it scrolls (pending-requests.css). */
  const STACK_SHARE = 0.6;

  const faults: string[] = [];
  const said = new Set<string>();
  const say = (fault: string) => {
    if (said.has(fault)) return;
    said.add(fault);
    if (faults.length < LIMIT) faults.push(fault);
  };
  const name = (element: Element) => {
    const id = element.id === "" ? "" : `#${element.id}`;
    const classes = [...element.classList]
      .slice(0, 2)
      .map((each) => `.${each}`)
      .join("");
    return `${element.tagName.toLowerCase()}${id}${classes}`;
  };
  const px = (value: number) => `${String(Math.round(value))}px`;
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element) => {
    const known = styles.get(element);
    if (known !== undefined) return known;
    const read = getComputedStyle(element);
    styles.set(element, read);
    return read;
  };
  const drawn = (element: Element) => {
    if (element.getClientRects().length === 0) return false;
    const style = styleOf(element);
    return style.visibility === "visible" && style.opacity !== "0";
  };

  // 1. Nothing scrolls sideways or runs past the edge of its frame.
  const page = document.scrollingElement;
  if (page !== null && page.scrollWidth > page.clientWidth + 1)
    say(`the window scrolls sideways by ${px(page.scrollWidth - page.clientWidth)}`);
  for (const frame of document.querySelectorAll(FRAMES)) {
    if (!drawn(frame)) continue;
    const bounds = frame.getBoundingClientRect();
    const pending: Array<{ readonly element: Element; readonly clipped: boolean }> = [
      { element: frame, clipped: false },
    ];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { element } = next;
      if (element !== frame && (!drawn(element) || element.matches(SIDEWAYS_BY_DESIGN))) continue;
      const style = styleOf(element);
      if (style.position === "fixed" && element !== frame) continue;
      const scrolls = style.overflowX === "auto" || style.overflowX === "scroll";
      if (scrolls && element.scrollWidth > element.clientWidth + 1) {
        say(
          `${name(element)} scrolls sideways by ${px(element.scrollWidth - element.clientWidth)} in ${name(frame)}`,
        );
        continue;
      }
      if (!next.clipped && element !== frame) {
        const box = element.getBoundingClientRect();
        const past = Math.max(box.right - bounds.right, bounds.left - box.left);
        // A focus ring or a badge on a corner may stand a few pixels proud.
        if (box.width > 0 && box.height > 0 && past > 8) {
          say(`${name(element)} runs ${px(past)} past the edge of ${name(frame)}`);
          continue;
        }
      }
      const clipped = next.clipped || style.overflowX !== "visible";
      for (const child of element.children) pending.push({ element: child, clipped });
    }
  }

  // 2. The cards that ask stand whole above the composer, however long the transcript.
  for (const stack of document.querySelectorAll<HTMLElement>(".thread-pending-requests")) {
    const pane = stack.parentElement;
    if (pane === null || !drawn(stack)) continue;
    const card = [...stack.querySelectorAll<HTMLElement>(".ask-card")].find(
      (each) => !each.hidden && drawn(each),
    );
    if (card === undefined) continue;
    // A squeezed stack hands the squeeze to its card, which scrolls inside
    // itself, so what the stack needs is its own extent plus what its card
    // and the card's body hide.
    const hidden = [card, ...card.querySelectorAll<HTMLElement>(".ask-card__body")]
      .map((each) => Math.max(0, each.scrollHeight - each.clientHeight))
      .reduce((sum, each) => sum + each, 0);
    const needs = stack.scrollHeight + hidden;
    const room = Math.min(needs, Math.floor(pane.clientHeight * STACK_SHARE));
    if (stack.clientHeight < room - 1)
      say(`the cards above the composer are squeezed to ${px(stack.clientHeight)} of ${px(needs)}`);
    const box = stack.getBoundingClientRect();
    if (box.top < -1 || box.bottom > window.innerHeight + 1)
      say("the cards above the composer stand partly outside the window");
  }

  // 3. No text touches a border, or the edge of a dialog.
  const alpha = (color: string) => {
    const slashed = /\/\s*([\d.]+)(%?)\s*\)$/.exec(color);
    if (slashed !== null) return Number(slashed[1]) / (slashed[2] === "%" ? 100 : 1);
    const legacy = /^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/.exec(color);
    return legacy === null ? 1 : Number(legacy[1]);
  };
  type Side = "top" | "right" | "bottom" | "left";
  const SIDES: ReadonlyArray<Side> = ["top", "right", "bottom", "left"];
  const length = (style: CSSStyleDeclaration, property: string) =>
    Number.parseFloat(style.getPropertyValue(property)) || 0;
  /** Whether the element draws a line on that side; a dialog's edge counts as one. */
  const hasEdge = (element: Element, style: CSSStyleDeclaration, side: Side) => {
    if (element.matches("[role='dialog'], [role='alertdialog']")) return true;
    const line = style.getPropertyValue(`border-${side}-style`);
    return (
      length(style, `border-${side}-width`) >= 0.5 &&
      line !== "none" &&
      line !== "hidden" &&
      alpha(style.getPropertyValue(`border-${side}-color`)) > 0.02
    );
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (faults.length >= LIMIT) break;
    const words = (node.nodeValue ?? "").trim();
    const parent = node.parentElement;
    if (words === "" || parent === null || parent.closest(UNREAD_TEXT) !== null) continue;
    if (!parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()].filter((each) => each.width > 1 && each.height > 1);
    if (lines.length === 0) continue;
    const text = {
      top: Math.min(...lines.map((each) => each.top)),
      right: Math.max(...lines.map((each) => each.right)),
      bottom: Math.max(...lines.map((each) => each.bottom)),
      left: Math.min(...lines.map((each) => each.left)),
    };
    const decided = new Set<Side>();
    for (
      let element: Element | null = parent;
      element !== null && element !== document.body && decided.size < SIDES.length;
      element = element.parentElement
    ) {
      const style = styleOf(element);
      const box = element.getBoundingClientRect();
      const inner = {
        top: box.top + length(style, "border-top-width"),
        right: box.right - length(style, "border-right-width"),
        bottom: box.bottom - length(style, "border-bottom-width"),
        left: box.left + length(style, "border-left-width"),
      };
      // What a clipping ancestor hides is not drawn. Words cut by a scrolled
      // edge end there by design, so that side is settled; words shortened to
      // an ellipsis end at the padding, and are still measured.
      if (style.overflowX !== "visible") {
        const ellipsis = style.textOverflow === "ellipsis";
        const left = inner.left + (ellipsis ? length(style, "padding-left") : 0);
        const right = inner.right - (ellipsis ? length(style, "padding-right") : 0);
        if (text.left < left) {
          text.left = left;
          if (!ellipsis) decided.add("left");
        }
        if (text.right > right) {
          text.right = right;
          if (!ellipsis) decided.add("right");
        }
      }
      if (style.overflowY !== "visible") {
        if (text.top < inner.top) {
          text.top = inner.top;
          decided.add("top");
        }
        if (text.bottom > inner.bottom) {
          text.bottom = inner.bottom;
          decided.add("bottom");
        }
      }
      if (text.right - text.left < 1 || text.bottom - text.top < 1) break;
      // An underline drawn as a border belongs to its words. So does the
      // box of a small mark (a key hint, a step's number, a monogram): its
      // one line sits centred between two edges a hair apart, by design.
      const underline = style.display === "inline";
      const centred =
        !decided.has("top") &&
        !decided.has("bottom") &&
        hasEdge(element, style, "top") &&
        hasEdge(element, style, "bottom") &&
        Math.abs(text.top - inner.top - (inner.bottom - text.bottom)) <= 2;
      for (const side of SIDES) {
        if (decided.has(side) || !hasEdge(element, style, side)) continue;
        decided.add(side);
        const upright = side === "left" || side === "right";
        if (!upright && (underline || centred)) continue;
        const gap =
          side === "top"
            ? text.top - inner.top
            : side === "right"
              ? inner.right - text.right
              : side === "bottom"
                ? inner.bottom - text.bottom
                : text.left - inner.left;
        if (gap < (upright ? SIDE_ROOM : LINE_ROOM))
          say(
            `"${words.slice(0, 32)}" ${gap < 0 ? "crosses" : "touches"} the ${side} edge of ${name(element)}`,
          );
      }
      // A part placed over its container (a count on a corner) is not held by it.
      if (style.position === "absolute" || style.position === "fixed") break;
    }
  }
  // 4. The sidebar's ground is a step darker than the page beside it, in light
  // and in dark. The window paints both as one gradient (shell.css) and has no
  // frame between them, so where the step is lost only a hairline parts them.
  // A narrow window has a drawer in the sidebar's place, and a hidden sidebar
  // leaves the page alone.
  for (const shell of document.querySelectorAll(".shell-frame:not(.shell--sidebar-collapsed)")) {
    if (!drawn(shell) || !window.matchMedia("(min-width: 681px)").matches) continue;
    const grounds = styleOf(shell).backgroundImage.match(/(?:rgba?|color)\([^()]*\)/g) ?? [];
    const [sidebar, stage] = grounds.map((color) => {
      // The browser gives a plain colour in 0 to 255 and a mixed one in 0 to 1.
      const [red = 0, green = 0, blue = 0] = (color.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(
        Number,
      );
      const share = color.startsWith("rgb") ? 1 / 255 : 1;
      return (0.2126 * red + 0.7152 * green + 0.0722 * blue) * share;
    });
    if (grounds.length !== 2 || sidebar === undefined || stage === undefined)
      say(`${name(shell)} does not paint a sidebar's ground and a page's`);
    else if (sidebar > stage - 0.005)
      say(`the sidebar is not darker than the page beside it (${grounds.join(" and ")})`);
  }
  // 5. Environment's card takes no room from a thread it floats over. A card
  // that still held a track of the pane's grid took half the pane from any
  // thread with nothing in it as wide as the column.
  for (const card of document.querySelectorAll(
    ".floating-environment:is([data-placement='over'], [data-placement='margin'])",
  )) {
    const pane = card.closest(".workspace-pane");
    const thread = pane?.querySelector(":scope > .workspace-pane__panel");
    if (!drawn(card) || pane === null || thread === null || thread === undefined) continue;
    const lost = pane.clientWidth - thread.getBoundingClientRect().width;
    if (lost > 1) say(`the thread under Environment's card is ${px(lost)} short of its pane`);
  }
  // 6. Zen's desk is one screen with no pan: a card past its edge is out of reach.
  for (const desk of document.querySelectorAll(".zen-surface")) {
    const room = desk.getBoundingClientRect();
    for (const card of desk.querySelectorAll(".zen-el")) {
      const box = card.getBoundingClientRect();
      const past = Math.max(
        room.left - box.left,
        room.top - box.top,
        box.right - room.right,
        box.bottom - room.bottom,
      );
      if (past > 1)
        say(`the card "${card.getAttribute("aria-label") ?? ""}" runs ${px(past)} past the desk`);
    }
  }
  // 7. A request a thread on the desk waits with stands there with its question
  // and every answer in view, or as one line that opens the thread.
  for (const thread of document.querySelectorAll(".zen-thread-element__surface")) {
    const card = thread.querySelector(".ask-stack:not([data-folded]) .ask-card:not([hidden])");
    if (card === null) continue;
    const inView = (part: Element | null, within: ReadonlyArray<Element>) =>
      part !== null &&
      drawn(part) &&
      within.every((each) => {
        const [box, room] = [part.getBoundingClientRect(), each.getBoundingClientRect()];
        return box.top >= room.top - 1 && box.bottom <= room.bottom + 1;
      });
    const title = card.querySelector(".ask-card__title");
    const answers = [...card.querySelectorAll(".ask-card__answers button")];
    const whole = [title, ...answers].every((part) => inView(part, [card, thread]));
    if (!whole && !inView(thread.querySelector(".zen-request"), [thread]))
      say(`"${title?.textContent?.slice(0, 32) ?? ""}" cannot be answered on the desk`);
  }
  return faults;
}
