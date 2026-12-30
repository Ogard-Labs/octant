import {
  CANVAS_MAX_WHITEBOARD_ITEMS,
  CANVAS_MAX_WHITEBOARD_LABEL_LENGTH,
  CANVAS_MAX_WHITEBOARD_TEXT_LENGTH,
  CANVAS_WHITEBOARD_EXTENT,
  decodeCanvasNodeId,
  type CanvasWhiteboardBlock,
  type CanvasWhiteboardConnector,
  type CanvasWhiteboardItem,
  type CanvasWhiteboardSection,
} from "@octant/contracts/canvas";

/** A note's edge when it names none: a square that holds a sentence or two. */
export const WHITEBOARD_NOTE_EDGE = 160;
/** A text item's width when it names none. */
export const WHITEBOARD_TEXT_WIDTH = 240;
/** Space between a note's or a shape's edge and its words. */
export const WHITEBOARD_PADDING = 12;
/** Space kept around what a board draws when it is fitted to a view. */
export const WHITEBOARD_MARGIN = 32;
/** A section's label sits in a band this tall along its top edge. */
export const WHITEBOARD_SECTION_LABEL_BAND = 28;

/**
 * Type sizes for each kind of words on a board, with the advance an average
 * character takes. Every surface wraps with these numbers, so a note breaks
 * its lines in the same places in the app, an export, and a public link.
 */
export const WHITEBOARD_TYPE = {
  note: { fontSize: 14, lineHeight: 19, charWidth: 7.4 },
  body: { fontSize: 15, lineHeight: 21, charWidth: 7.8 },
  title: { fontSize: 22, lineHeight: 28, charWidth: 11.6 },
  label: { fontSize: 13, lineHeight: 17, charWidth: 6.9 },
} as const;
export type WhiteboardTypeRole = keyof typeof WHITEBOARD_TYPE;

export interface WhiteboardPoint {
  readonly x: number;
  readonly y: number;
}

export interface WhiteboardBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What a layout reads: the live block and a shared one both fit. */
export interface WhiteboardInput {
  readonly items: ReadonlyArray<CanvasWhiteboardItem>;
  readonly connectors?: ReadonlyArray<CanvasWhiteboardConnector> | undefined;
  readonly sections?: ReadonlyArray<CanvasWhiteboardSection> | undefined;
}

export interface WhiteboardPlacedItem {
  readonly item: CanvasWhiteboardItem;
  readonly box: WhiteboardBox;
  readonly role: WhiteboardTypeRole;
  /** The item's words, wrapped to its width and cut to the lines that fit. */
  readonly lines: ReadonlyArray<string>;
  /** The section the item's centre falls in, if any. */
  readonly sectionId: string | undefined;
}

export interface WhiteboardPlacedConnector {
  readonly connector: CanvasWhiteboardConnector;
  readonly from: WhiteboardPoint;
  readonly to: WhiteboardPoint;
  readonly mid: WhiteboardPoint;
}

export interface WhiteboardPlacedSection {
  readonly section: CanvasWhiteboardSection;
  readonly box: WhiteboardBox;
}

export interface WhiteboardLayout {
  readonly items: ReadonlyArray<WhiteboardPlacedItem>;
  readonly connectors: ReadonlyArray<WhiteboardPlacedConnector>;
  readonly sections: ReadonlyArray<WhiteboardPlacedSection>;
  /** Everything the board draws, with the fitting margin around it. */
  readonly bounds: WhiteboardBox;
}

const ELLIPSIS = "\u2026";

/**
 * Breaks words into lines no wider than `width` at the role's type size. A
 * word longer than a line is broken where it reaches the edge. With
 * `maxLines`, the last line kept ends in an ellipsis when words are cut.
 */
export function wrapWhiteboardText(
  text: string,
  width: number,
  role: WhiteboardTypeRole,
  maxLines?: number,
): ReadonlyArray<string> {
  const perLine = Math.max(1, Math.floor(width / WHITEBOARD_TYPE[role].charWidth));
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const raw of paragraph.split(/\s+/)) {
      if (raw === "") continue;
      let word = raw;
      while (word.length > perLine) {
        if (line !== "") {
          lines.push(line);
          line = "";
        }
        lines.push(word.slice(0, perLine));
        word = word.slice(perLine);
      }
      if (line === "") line = word;
      else if (line.length + 1 + word.length <= perLine) line = `${line} ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  if (maxLines === undefined || lines.length <= maxLines) return lines;
  const kept = lines.slice(0, Math.max(1, maxLines));
  const last = kept[kept.length - 1] ?? "";
  kept[kept.length - 1] =
    last.length + 1 > perLine ? `${last.slice(0, perLine - 1)}${ELLIPSIS}` : `${last}${ELLIPSIS}`;
  return kept;
}

/** How much of a shape's width its words may take: a curve or a point leaves less room. */
function shapeTextShare(item: CanvasWhiteboardItem): number {
  if (item.type !== "shape") return 1;
  if (item.shape === "ellipse") return 0.72;
  if (item.shape === "diamond") return 0.55;
  return 1;
}

/** Where an item sits and what of its words it shows. */
export function placeWhiteboardItem(
  item: CanvasWhiteboardItem,
): Omit<WhiteboardPlacedItem, "sectionId"> {
  switch (item.type) {
    case "note": {
      const width = item.width ?? WHITEBOARD_NOTE_EDGE;
      const height = item.height ?? WHITEBOARD_NOTE_EDGE;
      const inner = height - WHITEBOARD_PADDING * 2;
      const lines = wrapWhiteboardText(
        item.text,
        width - WHITEBOARD_PADDING * 2,
        "note",
        Math.max(1, Math.floor(inner / WHITEBOARD_TYPE.note.lineHeight)),
      );
      return { item, box: { x: item.x, y: item.y, width, height }, role: "note", lines };
    }
    case "text": {
      const width = item.width ?? WHITEBOARD_TEXT_WIDTH;
      const role = item.size === "title" ? "title" : "body";
      const lines = wrapWhiteboardText(item.text, width, role);
      const height = Math.max(
        WHITEBOARD_TYPE[role].lineHeight,
        lines.length * WHITEBOARD_TYPE[role].lineHeight,
      );
      return { item, box: { x: item.x, y: item.y, width, height }, role, lines };
    }
    case "image":
      // A picture has no words of its own: its alt text and caption stay on
      // the image block it names, and the box keeps the whole picture.
      return {
        item,
        box: { x: item.x, y: item.y, width: item.width, height: item.height },
        role: "label",
        lines: [],
      };
    case "shape": {
      const inner = item.height - WHITEBOARD_PADDING * 2;
      const lines =
        item.label === undefined
          ? []
          : wrapWhiteboardText(
              item.label,
              (item.width - WHITEBOARD_PADDING * 2) * shapeTextShare(item),
              "label",
              Math.max(1, Math.floor(inner / WHITEBOARD_TYPE.label.lineHeight)),
            );
      return {
        item,
        box: { x: item.x, y: item.y, width: item.width, height: item.height },
        role: "label",
        lines,
      };
    }
  }
}

function centreOf(box: WhiteboardBox): WhiteboardPoint {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function holds(box: WhiteboardBox, point: WhiteboardPoint): boolean {
  return (
    point.x >= box.x &&
    point.x <= box.x + box.width &&
    point.y >= box.y &&
    point.y <= box.y + box.height
  );
}

/**
 * The section an item belongs to: the one its centre falls in, and the
 * smallest of several, so a section drawn inside another files its own notes.
 */
export function whiteboardSectionAt(
  sections: ReadonlyArray<CanvasWhiteboardSection>,
  box: WhiteboardBox,
): string | undefined {
  const centre = centreOf(box);
  let found: CanvasWhiteboardSection | undefined;
  for (const section of sections) {
    if (!holds(section, centre)) continue;
    if (found === undefined || section.width * section.height < found.width * found.height) {
      found = section;
    }
  }
  return found === undefined ? undefined : String(found.sectionId);
}

/**
 * Where a line from the centre of `box` toward `toward` leaves the item's
 * outline: its rectangle, its ellipse, or its diamond.
 */
function edgePoint(
  placed: Omit<WhiteboardPlacedItem, "sectionId">,
  toward: WhiteboardPoint,
): WhiteboardPoint {
  const { box, item } = placed;
  const centre = centreOf(box);
  const dx = toward.x - centre.x;
  const dy = toward.y - centre.y;
  if (dx === 0 && dy === 0) return centre;
  const rx = box.width / 2;
  const ry = box.height / 2;
  let t: number;
  if (item.type === "shape" && item.shape === "ellipse") {
    t = 1 / Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2);
  } else if (item.type === "shape" && item.shape === "diamond") {
    t = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
  } else {
    t = Math.min(dx === 0 ? Infinity : rx / Math.abs(dx), dy === 0 ? Infinity : ry / Math.abs(dy));
  }
  t = Math.min(t, 1);
  return { x: centre.x + dx * t, y: centre.y + dy * t };
}

function union(boxes: ReadonlyArray<WhiteboardBox>): WhiteboardBox {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  if (!Number.isFinite(left)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Lays a board out: each item's box and wrapped words, the section it is
 * filed in, each connector's ends on the outlines it joins, and the bounds a
 * view fits. A connector naming an item the board lacks is skipped, which
 * the Canvas policy refuses before a board is stored.
 */
export function layoutCanvasWhiteboard(board: WhiteboardInput): WhiteboardLayout {
  const sectionList = board.sections ?? [];
  const sections = sectionList.map((section) => ({
    section,
    box: { x: section.x, y: section.y, width: section.width, height: section.height },
  }));
  const items = board.items.map((item) => {
    const placed = placeWhiteboardItem(item);
    return { ...placed, sectionId: whiteboardSectionAt(sectionList, placed.box) };
  });
  const byId = new Map(items.map((placed) => [String(placed.item.itemId), placed]));
  const connectors: WhiteboardPlacedConnector[] = [];
  for (const connector of board.connectors ?? []) {
    const from = byId.get(String(connector.from));
    const to = byId.get(String(connector.to));
    if (from === undefined || to === undefined || from === to) continue;
    const start = edgePoint(from, centreOf(to.box));
    const end = edgePoint(to, centreOf(from.box));
    connectors.push({
      connector,
      from: start,
      to: end,
      mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    });
  }
  const drawn = union([
    ...items.map((placed) => placed.box),
    ...sections.map((placed) => placed.box),
  ]);
  return {
    items,
    connectors,
    sections,
    bounds: {
      x: drawn.x - WHITEBOARD_MARGIN,
      y: drawn.y - WHITEBOARD_MARGIN,
      width: drawn.width + WHITEBOARD_MARGIN * 2,
      height: drawn.height + WHITEBOARD_MARGIN * 2,
    },
  };
}

function clampCoordinate(value: number): number {
  return Math.max(-CANVAS_WHITEBOARD_EXTENT, Math.min(CANVAS_WHITEBOARD_EXTENT, Math.round(value)));
}

type WhiteboardItems = CanvasWhiteboardBlock["items"];

function mapItems(
  items: WhiteboardItems,
  change: (item: CanvasWhiteboardItem) => CanvasWhiteboardItem,
): WhiteboardItems {
  const [first, ...rest] = items;
  return [change(first), ...rest.map(change)];
}

/**
 * Moves items to new positions, rounded to whole points and held inside the
 * board's extent. Ids the board lacks are ignored.
 */
export function moveWhiteboardItems(
  board: CanvasWhiteboardBlock,
  positions: ReadonlyMap<string, WhiteboardPoint>,
): CanvasWhiteboardBlock {
  if (positions.size === 0) return board;
  return {
    ...board,
    items: mapItems(board.items, (item) => {
      const next = positions.get(String(item.itemId));
      if (next === undefined) return item;
      return { ...item, x: clampCoordinate(next.x), y: clampCoordinate(next.y) };
    }),
  };
}

/**
 * Moves a section by an offset, and the items filed in it with it, so a
 * cluster travels as one.
 */
export function moveWhiteboardSection(
  board: CanvasWhiteboardBlock,
  sectionId: string,
  offset: WhiteboardPoint,
): CanvasWhiteboardBlock {
  const sections = board.sections ?? [];
  const section = sections.find((candidate) => String(candidate.sectionId) === sectionId);
  if (section === undefined || (offset.x === 0 && offset.y === 0)) return board;
  const positions = new Map<string, WhiteboardPoint>();
  for (const item of board.items) {
    const placed = placeWhiteboardItem(item);
    if (whiteboardSectionAt(sections, placed.box) !== sectionId) continue;
    positions.set(String(item.itemId), { x: item.x + offset.x, y: item.y + offset.y });
  }
  const moved = moveWhiteboardItems(board, positions);
  return {
    ...moved,
    sections: sections.map((candidate) =>
      candidate === section
        ? {
            ...candidate,
            x: clampCoordinate(candidate.x + offset.x),
            y: clampCoordinate(candidate.y + offset.y),
          }
        : candidate,
    ),
  };
}

/**
 * Rewrites an item's words: a note's or a text's text, or a shape's label.
 * Blank words leave a note or a text as it was, and take a shape's label away.
 * Words past the field's bound are cut there.
 */
export function editWhiteboardItemText(
  board: CanvasWhiteboardBlock,
  itemId: string,
  text: string,
): CanvasWhiteboardBlock {
  const words = text.trim();
  return {
    ...board,
    items: mapItems(board.items, (item) => {
      if (String(item.itemId) !== itemId || item.type === "image") return item;
      if (item.type === "shape") {
        if (words === "") {
          const { label: _label, ...rest } = item;
          return rest;
        }
        return { ...item, label: words.slice(0, CANVAS_MAX_WHITEBOARD_LABEL_LENGTH).trim() };
      }
      return words === ""
        ? item
        : { ...item, text: words.slice(0, CANVAS_MAX_WHITEBOARD_TEXT_LENGTH).trim() };
    }),
  };
}

/** Space kept between a new note and what already stands on the board. */
const NOTE_GAP = 16;

/**
 * Where a note centred on `at` covers nothing: `at` itself when it is free,
 * and otherwise the nearest free place beside something on the board, in line
 * with it, so notes added one after another stand in rows and columns.
 */
function freeNotePlace(board: WhiteboardInput, at: WhiteboardPoint): WhiteboardPoint {
  const boxes = board.items.map((item) => placeWhiteboardItem(item).box);
  const free = (place: WhiteboardPoint) =>
    boxes.every(
      (box) =>
        place.x + WHITEBOARD_NOTE_EDGE + NOTE_GAP <= box.x ||
        box.x + box.width + NOTE_GAP <= place.x ||
        place.y + WHITEBOARD_NOTE_EDGE + NOTE_GAP <= box.y ||
        box.y + box.height + NOTE_GAP <= place.y,
    );
  const wanted = { x: at.x - WHITEBOARD_NOTE_EDGE / 2, y: at.y - WHITEBOARD_NOTE_EDGE / 2 };
  if (free(wanted)) return wanted;
  const step = WHITEBOARD_NOTE_EDGE + NOTE_GAP;
  const away = (place: WhiteboardPoint) => Math.hypot(place.x - wanted.x, place.y - wanted.y);
  // Something always stands furthest right, and its right side is free.
  return (
    boxes
      .flatMap((box) => [
        { x: box.x + box.width + NOTE_GAP, y: box.y },
        { x: box.x, y: box.y + box.height + NOTE_GAP },
        { x: box.x - step, y: box.y },
        { x: box.x, y: box.y - step },
      ])
      .filter(free)
      .reduce<WhiteboardPoint | undefined>(
        (nearest, place) =>
          nearest === undefined || away(place) < away(nearest) ? place : nearest,
        undefined,
      ) ?? wanted
  );
}

/**
 * Adds a note centred on `at`, or as near it as a note covers nothing, named
 * with the first free `note-N` id. A full board gains nothing and answers
 * undefined.
 */
export function addWhiteboardNote(
  board: CanvasWhiteboardBlock,
  at: WhiteboardPoint,
  text: string,
): { readonly block: CanvasWhiteboardBlock; readonly itemId: string } | undefined {
  if (board.items.length >= CANVAS_MAX_WHITEBOARD_ITEMS) return undefined;
  const taken = new Set(board.items.map((item) => String(item.itemId)));
  let index = board.items.length + 1;
  while (taken.has(`note-${String(index)}`)) index += 1;
  const itemId = `note-${String(index)}`;
  const words = text.trim().slice(0, CANVAS_MAX_WHITEBOARD_TEXT_LENGTH).trim();
  const place = freeNotePlace(board, at);
  const note: CanvasWhiteboardItem = {
    itemId: decodeCanvasNodeId(itemId),
    type: "note",
    text: words === "" ? "New note" : words,
    x: clampCoordinate(place.x),
    y: clampCoordinate(place.y),
  };
  const [first, ...rest] = board.items;
  return { block: { ...board, items: [first, ...rest, note] }, itemId };
}

/**
 * Takes an item off the board with every connector that joins it. A board
 * keeps at least one item, so removing its last answers undefined.
 */
export function removeWhiteboardItem(
  board: CanvasWhiteboardBlock,
  itemId: string,
): CanvasWhiteboardBlock | undefined {
  const kept = board.items.filter((item) => String(item.itemId) !== itemId);
  const [first, ...rest] = kept;
  if (first === undefined || kept.length === board.items.length) return undefined;
  const { connectors: _connectors, ...withoutConnectors } = board;
  const connectors = (board.connectors ?? []).filter(
    (connector) => String(connector.from) !== itemId && String(connector.to) !== itemId,
  );
  return {
    ...withoutConnectors,
    items: [first, ...rest],
    ...(connectors.length === 0 ? {} : { connectors }),
  };
}

/** Items in reading order: top to bottom, then left to right. */
function readingOrder<T extends { readonly y: number; readonly x: number }>(
  values: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return [...values].sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * What a picture on a board reads as, by the image block it names: its alt
 * text, which the board's own item does not hold.
 */
export type WhiteboardPictureWords = (imageBlockId: string) => string | undefined;

/** The words a picture reads as in a board's list: "Image: " and its alt text. */
export function whiteboardPictureReading(alt: string | undefined): string {
  return alt === undefined || alt.trim() === "" ? "An image" : `Image: ${alt}`;
}

function itemWords(
  item: CanvasWhiteboardItem,
  pictures: WhiteboardPictureWords | undefined,
): string | undefined {
  if (item.type === "image") {
    return whiteboardPictureReading(pictures?.(String(item.imageBlockId)));
  }
  return item.type === "shape" ? item.label : item.text;
}

export interface WhiteboardOutlineGroup {
  /** The section's label, or undefined for what lies outside every section. */
  readonly label: string | undefined;
  readonly sectionId: string | undefined;
  readonly entries: ReadonlyArray<string>;
}

export interface WhiteboardOutline {
  readonly groups: ReadonlyArray<WhiteboardOutlineGroup>;
  /** Each connector as "from → to", with its label after a colon. */
  readonly links: ReadonlyArray<string>;
}

/**
 * A board read as an outline: each section's words in reading order, then
 * what lies outside every section, then the connectors. Exports without a
 * picture, the agent's reading of a board, and a section turned into another
 * kind all start from this.
 */
export function whiteboardOutline(
  board: WhiteboardInput,
  pictures?: WhiteboardPictureWords,
): WhiteboardOutline {
  const layout = layoutCanvasWhiteboard(board);
  const groups: WhiteboardOutlineGroup[] = [];
  for (const section of readingOrder(layout.sections.map((placed) => placed.section))) {
    const id = String(section.sectionId);
    const entries = readingOrder(
      layout.items.filter((placed) => placed.sectionId === id).map((placed) => placed.item),
    ).flatMap((item) => itemWords(item, pictures) ?? []);
    groups.push({ label: section.label, sectionId: id, entries });
  }
  const loose = readingOrder(
    layout.items.filter((placed) => placed.sectionId === undefined).map((placed) => placed.item),
  ).flatMap((item) => itemWords(item, pictures) ?? []);
  if (loose.length > 0) groups.push({ label: undefined, sectionId: undefined, entries: loose });
  // An unlabelled shape is named by its outline, never by its id.
  const words = new Map(
    board.items.map((item) => [
      String(item.itemId),
      itemWords(item, pictures) ?? (item.type === "shape" ? `a ${item.shape}` : ""),
    ]),
  );
  const links = layout.connectors.map(({ connector }) => {
    const from = words.get(String(connector.from)) ?? "";
    const to = words.get(String(connector.to)) ?? "";
    return connector.label === undefined
      ? `${from} \u2192 ${to}`
      : `${from} \u2192 ${to}: ${connector.label}`;
  });
  return { groups, links };
}
