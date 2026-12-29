import "../styles/scroll-fade.css";
import { strip } from "../ui/scrollFade";
import "./composerEdgeFade.css";

/** The deepest a fade reaches in from an edge, about one line of the draft. */
const FADE_PX = 24;
/** The space kept clear around the caret's line, so its tallest letters stay whole. */
const CARET_CLEARANCE_PX = 4;

/**
 * Where the line being written stands, or undefined while the prompt is not
 * being written in. A caret on an empty line has no box of its own, so the
 * line it stands on answers for it.
 */
function caretLine(
  root: HTMLElement,
): { readonly top: number; readonly bottom: number } | undefined {
  if (root.ownerDocument.activeElement !== root) return undefined;
  const selection = root.ownerDocument.getSelection();
  const node = selection?.focusNode;
  if (selection === null || node === null || node === undefined || !root.contains(node)) {
    return undefined;
  }
  const range = root.ownerDocument.createRange();
  range.setStart(node, selection.focusOffset);
  const box = range.getClientRects()[0];
  if (box !== undefined) return box;
  const line =
    node.childNodes[selection.focusOffset] ?? node.childNodes[selection.focusOffset - 1] ?? node;
  return (line instanceof Element ? line : line.parentElement)?.getBoundingClientRect();
}

const px = (length: string) => Number.parseFloat(length) || 0;

/**
 * The empty room over the draft's first line and under its last: the prompt's
 * own padding, and the air a line keeps around its letters. The browser scrolls
 * the caret into view and no further, so this much stays out of sight while the
 * draft's end is being written, and hides nothing.
 */
function roomAroundWords(root: HTMLElement): { readonly top: number; readonly bottom: number } {
  const { fontSize, lineHeight, paddingBottom, paddingTop } = getComputedStyle(root);
  const air = Math.max(0, (px(lineHeight) - px(fontSize)) / 2);
  return { top: px(paddingTop) + air, bottom: px(paddingBottom) + air };
}

/**
 * Fades the prompt's text out at an edge the draft goes on past, so a draft
 * taller than its box reads as one that scrolls. It is the fade of every box
 * that scrolls, with depths of its own: as deep as what is hidden there, a line
 * at most, and stopping short of the line being written. The edge it names in
 * `data-more` has a line too (`composerEdgeFade.css`), whatever is cut there.
 */
export function fadeComposerEdges(root: HTMLElement): void {
  const { clientHeight, scrollHeight, scrollTop } = root;
  const room = roomAroundWords(root);
  let above = Math.min(FADE_PX, scrollTop - room.top);
  let below = Math.min(FADE_PX, scrollHeight - clientHeight - scrollTop - room.bottom);
  if (above < 1 && below < 1) {
    root.removeAttribute("data-more");
    return;
  }
  const more = below < 1 ? "start" : above < 1 ? "end" : "both";
  const line = caretLine(root);
  const box = root.getBoundingClientRect();
  // A caret scrolled out of sight holds nothing back.
  if (line !== undefined && line.bottom > box.top && line.top < box.bottom) {
    above = Math.min(above, line.top - box.top - CARET_CLEARANCE_PX);
    below = Math.min(below, box.bottom - line.bottom - CARET_CLEARANCE_PX);
  }
  root.setAttribute("data-more", more);
  root.style.setProperty("--scroll-fade-start", `${String(Math.max(0, Math.round(above)))}px`);
  root.style.setProperty("--scroll-fade-end", `${String(Math.max(0, Math.round(below)))}px`);
  // The words fade alone, never the scrollbar beside them.
  const bar = strip(root.offsetWidth, root.clientWidth, root.clientLeft);
  root.style.setProperty("--scroll-fade-bar-x", bar);
}

/** Keeps the fades right while the prompt is scrolled, resized and written in. */
export function followComposerEdges(root: HTMLElement): () => void {
  const page = root.ownerDocument;
  let frame: number | undefined;
  const soon = () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      fadeComposerEdges(root);
    });
  };
  const onCaretMoved = () => {
    if (page.activeElement === root) soon();
  };
  soon();
  root.addEventListener("scroll", soon, { passive: true });
  root.addEventListener("focus", soon);
  root.addEventListener("blur", soon);
  page.addEventListener("selectionchange", onCaretMoved);
  // The prompt grows with its text to its largest height and only scrolls after
  // that, so its own size and its content are followed apart.
  const resized = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : undefined;
  resized?.observe(root);
  const rewritten = new MutationObserver(soon);
  rewritten.observe(root, { characterData: true, childList: true, subtree: true });
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    root.removeEventListener("scroll", soon);
    root.removeEventListener("focus", soon);
    root.removeEventListener("blur", soon);
    page.removeEventListener("selectionchange", onCaretMoved);
    resized?.disconnect();
    rewritten.disconnect();
  };
}
