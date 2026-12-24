/**
 * In-thread find uses bounded rendered batches to index the same text that
 * highlighting reads, without retaining off-window DOM nodes or ranges.
 */

/** The DOM `Range`, named apart from the virtualizer's own `Range`. */
export type TextMatch = ReturnType<Document["createRange"]>;

/** A visual match targets the whole host frame, never the page's document. */
type TranscriptMatch = TextMatch | HTMLElement;

export function matchTarget(match: TranscriptMatch): HTMLElement | null {
  return match instanceof HTMLElement ? match : match.startContainer.parentElement;
}

const CANVAS_SELECTOR = "[data-transcript-canvas]";

export function readTranscriptCanvasIds(row: Element): ReadonlyArray<string> {
  return Array.from(
    row.querySelectorAll(CANVAS_SELECTOR),
    (element) => element.getAttribute("data-transcript-canvas") ?? "",
  );
}

/** Phrasing elements: text on either side of one reads as a single run. */
const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
]);

interface Piece {
  readonly node: Text;
  readonly start: number;
}

/**
 * Text ranges matching `query` (case-insensitive, non-overlapping) in document
 * order. A match may cross inline formatting (`The **plan** is`), because the
 * text nodes of one block are searched as a single run; it never crosses a
 * block boundary.
 */
export function findTranscriptMatches(
  root: HTMLElement,
  query: string,
  visuals: ReadonlySet<string>,
): TranscriptMatch[] {
  const needle = query.toLowerCase();
  if (needle === "") return [];
  const matches: TranscriptMatch[] = [];
  for (const row of root.querySelectorAll("[data-transcript-row]")) {
    const ranges: TextMatch[] = [];
    visitTextRuns(row, (pieces, lowered) => matchRun(pieces, lowered, needle, ranges));
    // The visual usually precedes the answer and follows the tool rows.
    // Preserve this order even for several visuals in one reply.
    let offset = 0;
    if (visuals.size > 0) {
      for (const frame of row.querySelectorAll<HTMLElement>(CANVAS_SELECTOR)) {
        if (!visuals.has(frame.dataset.transcriptCanvas ?? "")) continue;
        while (offset < ranges.length) {
          const range = ranges[offset];
          if (
            range === undefined ||
            !(
              frame.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_PRECEDING
            )
          )
            break;
          matches.push(range);
          offset++;
        }
        matches.push(frame);
      }
    }
    for (const range of ranges.slice(offset)) matches.push(range);
  }
  return matches;
}

/** Plain text only: an index must not keep an unmounted row's DOM alive. */
export function readTranscriptText(row: Element): ReadonlyArray<string> {
  const runs: string[] = [];
  visitTextRuns(row, (_pieces, text) => runs.push(text));
  return runs;
}

function visitTextRuns(
  row: Element,
  visit: (pieces: ReadonlyArray<Piece>, text: string) => void,
): void {
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let block: Element | null = null;
  let pieces: Piece[] = [];
  let lowered = "";
  const flush = () => {
    if (pieces.length > 0) visit(pieces, lowered);
    pieces = [];
    lowered = "";
  };
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!(node instanceof Text) || node.data === "" || isHidden(node)) continue;
    const owner = blockOf(node);
    if (owner !== block) {
      flush();
      block = owner;
    }
    pieces.push({ node, start: lowered.length });
    const folded = node.data.toLowerCase();
    // A few characters change length when lowercased; keep offsets aligned.
    lowered += folded.length === node.data.length ? folded : node.data;
  }
  flush();
}

function blockOf(node: Text): Element | null {
  let element = node.parentElement;
  while (element !== null && INLINE_TAGS.has(element.localName)) element = element.parentElement;
  return element;
}

function matchRun(
  pieces: ReadonlyArray<Piece>,
  lowered: string,
  needle: string,
  ranges: TextMatch[],
): void {
  for (
    let at = lowered.indexOf(needle);
    at !== -1;
    at = lowered.indexOf(needle, at + needle.length)
  ) {
    const first = pieceAt(pieces, at, false);
    const last = pieceAt(pieces, at + needle.length, true);
    if (first === undefined || last === undefined) continue;
    const range = document.createRange();
    range.setStart(first.node, at - first.start);
    range.setEnd(last.node, at + needle.length - last.start);
    ranges.push(range);
  }
}

/** The piece holding `offset`; an end offset belongs to the piece it closes. */
function pieceAt(pieces: ReadonlyArray<Piece>, offset: number, isEnd: boolean): Piece | undefined {
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    const piece = pieces[index];
    if (piece === undefined) continue;
    if (isEnd ? offset > piece.start : offset >= piece.start) return piece;
  }
  return undefined;
}

/** Text inside a closed disclosure (other than its summary) is not on screen. */
function isHidden(node: Text): boolean {
  const parent = node.parentElement;
  if (parent === null) return true;
  if (parent.closest("[hidden], .sr-only") !== null) return true;
  const details = parent.closest("details");
  if (details === null || details.open) return false;
  const summary = parent.closest("summary");
  return summary === null || summary.parentElement !== details;
}

const ALL = "transcript-find";
const CURRENT = "transcript-find-current";

/** The active visual keeps its outline even without CSS Custom Highlights. */
export function paintTranscriptMatches(
  matches: ReadonlyArray<TranscriptMatch>,
  current: number,
): void {
  const ranges: TextMatch[] = [];
  for (const [index, match] of matches.entries()) {
    if (match instanceof HTMLElement)
      match.dataset.findVisual = index === current ? "current" : "match";
    else if (index !== current) ranges.push(match);
  }
  if (
    typeof CSS === "undefined" ||
    CSS.highlights === undefined ||
    typeof Highlight === "undefined"
  ) {
    return;
  }
  CSS.highlights.set(ALL, new Highlight(...ranges));
  const active = matches[current];
  if (active === undefined || active instanceof HTMLElement) CSS.highlights.delete(CURRENT);
  else CSS.highlights.set(CURRENT, new Highlight(active));
}

export function clearTranscriptMatches(root: HTMLElement | null): void {
  root
    ?.querySelectorAll("[data-find-visual]")
    .forEach((frame) => frame.removeAttribute("data-find-visual"));
  if (typeof CSS === "undefined" || CSS.highlights === undefined) return;
  CSS.highlights.delete(ALL);
  CSS.highlights.delete(CURRENT);
}

export function revealTranscriptMatch(match: TranscriptMatch | undefined): void {
  if (match !== undefined) matchTarget(match)?.scrollIntoView?.({ block: "center" });
}
