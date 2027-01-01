import type {
  CanvasImageBlock,
  CanvasWhiteboardBlock,
  CanvasWhiteboardItem,
} from "@octant/contracts/canvas";
import {
  addWhiteboardNote,
  editWhiteboardItemText,
  layoutCanvasWhiteboard,
  moveWhiteboardItems,
  moveWhiteboardSection,
  removeWhiteboardItem,
  whiteboardOutline,
  whiteboardPictureReading,
  WHITEBOARD_PADDING,
  WHITEBOARD_SECTION_LABEL_BAND,
  WHITEBOARD_TYPE,
  type WhiteboardPlacedItem,
  type WhiteboardPoint,
} from "@octant/domain/canvas-whiteboard-layout";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { CANVAS_BOARD_STARTER_TEXT } from "@octant/domain/canvas-quick-starts";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { Plus } from "../../ui/icons";
import type { CanvasCommentAgentSendResult } from "../canvasCommentAgentTurn";
import { BoardZoomControls, useBoardFitScale } from "./BoardZoomControls";
import { useCanvasStill } from "./canvasStill";
import type { DesignAssetRuntime } from "./designDocument";
import { askForImageBlockPicture, IMAGE_BLOCK_WORDS, type ImageBlockPicture } from "./ImageBlock";
import type { CanvasDocumentEditRuntime } from "./TextBlocks";

/** What a section can be turned into by the Canvas's thread. */
export type WhiteboardSectionKind = "diagram" | "outline" | "deck";

/**
 * Reaches the Canvas's own thread to turn a section into another kind. Absent
 * where the board cannot ask (a share, an older version, a paired browser).
 */
export interface CanvasWhiteboardAgentRuntime {
  readonly turnSection: (request: {
    readonly blockId: string;
    readonly sectionId: string;
    readonly into: WhiteboardSectionKind;
  }) => Promise<CanvasCommentAgentSendResult>;
}

const SECTION_KINDS: ReadonlyArray<{
  readonly kind: WhiteboardSectionKind;
  readonly name: string;
}> = [
  { kind: "diagram", name: "Diagram" },
  { kind: "outline", name: "Outline" },
  { kind: "deck", name: "Deck" },
];

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.2;
/**
 * The least of the board a fitted view shows, in board points: four notes
 * across and nearly three down. A board of one note is drawn as a note on a
 * board, never blown up to fill the block.
 */
const LEAST_VIEW = { width: 720, height: 480 } as const;
const KEYBOARD_NUDGE = 10;
const KEYBOARD_NUDGE_LARGE = 50;

interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

type Selection =
  | { readonly kind: "item"; readonly id: string }
  | { readonly kind: "section"; readonly id: string };

interface Drag {
  readonly kind: "item" | "section" | "pan";
  readonly id?: string;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

function capturePointer(event: PointerEvent<SVGElement>): void {
  const element = event.currentTarget;
  if (typeof element.setPointerCapture === "function") element.setPointerCapture(event.pointerId);
}

function releasePointer(event: PointerEvent<SVGElement>): void {
  const element = event.currentTarget;
  if (
    typeof element.hasPointerCapture === "function" &&
    element.hasPointerCapture(event.pointerId)
  ) {
    element.releasePointerCapture(event.pointerId);
  }
}

function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

/** The words a person edits on an item; a picture's stay on its image block. */
function wordsOf(item: CanvasWhiteboardItem): string {
  if (item.type === "image") return "";
  return item.type === "shape" ? (item.label ?? "") : item.text;
}

/** Whether an item still holds the starter's words, which nobody wrote. */
function isUnwritten(item: CanvasWhiteboardItem): boolean {
  return wordsOf(item) === CANVAS_BOARD_STARTER_TEXT;
}

const ITEM_KIND_NAMES = {
  note: "Note",
  text: "Text",
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
} as const;

function itemName(item: CanvasWhiteboardItem, pictures: BoardPictures): string {
  if (item.type === "image") {
    return whiteboardPictureReading(pictures.blocks.get(String(item.imageBlockId))?.alt);
  }
  const words = wordsOf(item);
  const kind = ITEM_KIND_NAMES[item.type === "shape" ? item.shape : item.type];
  return words === "" ? kind : `${kind}: ${words}`;
}

/** The image blocks a board places, by id, and where each one's picture stands. */
interface BoardPictures {
  readonly blocks: ReadonlyMap<string, CanvasImageBlock>;
  readonly drawn: ReadonlyMap<string, ImageBlockPicture>;
}

/**
 * Asks the host for each picture the board places, as an image block asks for
 * its own: under the Canvas version's authority, each time the board is drawn.
 * Without a host to ask, every picture is unavailable.
 */
function useBoardPictures(
  block: CanvasWhiteboardBlock,
  images: ReadonlyArray<CanvasImageBlock> | undefined,
  runtime: DesignAssetRuntime | undefined,
): BoardPictures {
  const blocks = useMemo(() => {
    const placed = new Set(
      block.items.flatMap((item) => (item.type === "image" ? [String(item.imageBlockId)] : [])),
    );
    return new Map(
      (images ?? [])
        .filter((image) => placed.has(String(image.blockId)))
        .map((image) => [String(image.blockId), image] as const),
    );
  }, [block.items, images]);
  const ids = [...blocks.keys()].join("\u0000");
  const [drawn, setDrawn] = useState<ReadonlyMap<string, ImageBlockPicture>>(new Map());
  useEffect(() => {
    const wanted = ids === "" ? [] : ids.split("\u0000");
    if (runtime === undefined) {
      setDrawn(new Map(wanted.map((id) => [id, { kind: "unavailable" }] as const)));
      return;
    }
    setDrawn(new Map(wanted.map((id) => [id, { kind: "loading" }] as const)));
    const stops = wanted.map((id) =>
      askForImageBlockPicture(runtime, id, (picture) =>
        setDrawn((shown) => new Map(shown).set(id, picture)),
      ),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [ids, runtime]);
  return { blocks, drawn };
}

/**
 * A picture on the board: the image block's picture fitted whole inside the
 * item's box over a faint frame, or the frame with a word on where it stands.
 */
function ItemPicture(props: {
  readonly placed: WhiteboardPlacedItem;
  readonly picture: ImageBlockPicture | undefined;
}) {
  const { box } = props.placed;
  const picture = props.picture ?? { kind: "unavailable" };
  return (
    <>
      <rect
        className="canvas-whiteboard__picture-frame"
        height={box.height}
        rx={4}
        width={box.width}
        x={box.x}
        y={box.y}
      />
      {picture.kind === "drawn" ? (
        <image
          className="canvas-whiteboard__picture"
          height={box.height}
          href={picture.url}
          preserveAspectRatio="xMidYMid meet"
          width={box.width}
          x={box.x}
          y={box.y}
        />
      ) : (
        <text
          className="canvas-whiteboard__picture-state"
          fontSize={WHITEBOARD_TYPE.label.fontSize}
          textAnchor="middle"
          x={box.x + box.width / 2}
          y={box.y + box.height / 2 + 4}
        >
          {IMAGE_BLOCK_WORDS[picture.kind]}
        </text>
      )}
    </>
  );
}

/** An item's words as SVG lines, from the same wrapping every export uses. */
function ItemWords(props: { readonly placed: WhiteboardPlacedItem }) {
  const { item, box, lines, role } = props.placed;
  const type = WHITEBOARD_TYPE[role];
  if (lines.length === 0) return null;
  if (item.type === "shape") {
    const top = box.y + box.height / 2 - (lines.length * type.lineHeight) / 2;
    return (
      <text
        className="canvas-whiteboard__words"
        data-role={role}
        fontSize={type.fontSize}
        textAnchor="middle"
      >
        {lines.map((line, index) => (
          <tspan
            key={index}
            x={box.x + box.width / 2}
            y={top + type.lineHeight * index + type.fontSize - 2}
          >
            {line}
          </tspan>
        ))}
      </text>
    );
  }
  const left = item.type === "note" ? box.x + WHITEBOARD_PADDING : box.x;
  const top = item.type === "note" ? box.y + WHITEBOARD_PADDING : box.y;
  return (
    <text
      className="canvas-whiteboard__words"
      data-hint={isUnwritten(item) ? "true" : undefined}
      data-role={role}
      fontSize={type.fontSize}
    >
      {lines.map((line, index) => (
        <tspan key={index} x={left} y={top + type.lineHeight * index + type.fontSize}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** The least room an item's words are written in, in board units: a short label has little of its own. */
const EDITOR_MIN_WIDTH = 140;
const EDITOR_MIN_HEIGHT = 44;

/**
 * An item's words while they are written, on the item in its own size and
 * place. Leaving it keeps them, as one edit; Escape leaves them as they were.
 */
function ItemEditor(props: {
  readonly placed: WhiteboardPlacedItem;
  readonly onDone: (words: string | undefined, keepFocus: boolean) => void;
}) {
  const { item, box, role } = props.placed;
  const type = WHITEBOARD_TYPE[role];
  const width = Math.max(box.width, EDITOR_MIN_WIDTH);
  const height = Math.max(box.height, EDITOR_MIN_HEIGHT);
  const field = useRef<HTMLTextAreaElement>(null);
  // Escape and the shortcut end the writing before the field loses focus, so
  // the blur that follows them is not a second answer.
  const done = useRef(false);
  const { onDone } = props;
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  // The starter's words are a hint: writing starts empty over them, and leaving
  // the note empty leaves the hint where it was.
  const unwritten = isUnwritten(item);
  const finish = (words: string | undefined, keepFocus: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(unwritten && words?.trim() === "" ? undefined : words, keepFocus);
  };
  return (
    <foreignObject
      height={height}
      onPointerDown={(event) => event.stopPropagation()}
      width={width}
      x={item.type === "shape" ? box.x - (width - box.width) / 2 : box.x}
      y={box.y}
    >
      <OctantTextarea
        aria-label={item.type === "shape" ? "Label" : "Words"}
        className="canvas-whiteboard__editor"
        data-item-type={item.type}
        defaultValue={unwritten ? "" : wordsOf(item)}
        placeholder={unwritten ? CANVAS_BOARD_STARTER_TEXT : undefined}
        onBlur={(event) => finish(event.currentTarget.value, false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finish(undefined, true);
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            finish(event.currentTarget.value, true);
          }
        }}
        ref={field}
        style={{ fontSize: type.fontSize, lineHeight: `${String(type.lineHeight)}px` }}
        unstyled
      />
    </foreignObject>
  );
}

function ItemShape(props: { readonly placed: WhiteboardPlacedItem }) {
  const { item, box } = props.placed;
  if (item.type === "image") return null;
  if (item.type === "text") {
    return (
      <rect
        className="canvas-whiteboard__text-hit"
        height={box.height}
        width={box.width}
        x={box.x}
        y={box.y}
      />
    );
  }
  if (item.type === "note") {
    return (
      <rect
        className="canvas-whiteboard__note"
        height={box.height}
        rx={6}
        width={box.width}
        x={box.x}
        y={box.y}
      />
    );
  }
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (item.shape === "ellipse") {
    return (
      <ellipse
        className="canvas-whiteboard__shape"
        cx={cx}
        cy={cy}
        rx={box.width / 2}
        ry={box.height / 2}
      />
    );
  }
  if (item.shape === "diamond") {
    return (
      <polygon
        className="canvas-whiteboard__shape"
        points={`${cx},${box.y} ${box.x + box.width},${cy} ${cx},${box.y + box.height} ${box.x},${cy}`}
      />
    );
  }
  return (
    <rect
      className="canvas-whiteboard__shape"
      height={box.height}
      rx={6}
      width={box.width}
      x={box.x}
      y={box.y}
    />
  );
}

/**
 * A whiteboard: notes, text, and shapes placed freely, with connectors and
 * sections, drawn from the shared layout. The board zooms, pans, and fits as
 * a diagram board does. Where the Canvas can be edited, an item or a section
 * moves by drag or by arrow keys, an item's words are written on the item
 * itself, and each change is journaled as the person's own edit. Where the
 * Canvas's thread can be asked, a selected section can be turned into a
 * diagram, an outline, or a deck.
 */
export function WhiteboardBlock(props: {
  readonly block: CanvasWhiteboardBlock;
  readonly editRuntime?: CanvasDocumentEditRuntime;
  readonly agentRuntime?: CanvasWhiteboardAgentRuntime;
  /** The Canvas's image blocks, which the board's pictures name. */
  readonly images?: ReadonlyArray<CanvasImageBlock>;
  /** Asks the host for a picture; absent, every picture is unavailable. */
  readonly assetRuntime?: DesignAssetRuntime;
}) {
  const { block, editRuntime, agentRuntime } = props;
  const pictures = useBoardPictures(block, props.images, props.assetRuntime);
  const still = useCanvasStill();
  const editable = editRuntime !== undefined && !still;
  const [overrides, setOverrides] = useState<ReadonlyMap<string, WhiteboardPoint>>(new Map());
  const [sectionShift, setSectionShift] = useState<
    { readonly id: string; readonly offset: WhiteboardPoint } | undefined
  >(undefined);
  // A newer version carries the truth; a drag from the older one is dropped.
  useEffect(() => {
    setOverrides(new Map());
    setSectionShift(undefined);
  }, [block]);
  const committedLayout = useMemo(() => layoutCanvasWhiteboard(block), [block]);
  const shown = useMemo(() => {
    let board = block;
    if (sectionShift !== undefined) {
      board = moveWhiteboardSection(board, sectionShift.id, sectionShift.offset);
    }
    return overrides.size === 0 ? board : moveWhiteboardItems(board, overrides);
  }, [block, overrides, sectionShift]);
  const layout = useMemo(
    () => (shown === block ? committedLayout : layoutCanvasWhiteboard(shown)),
    [block, committedLayout, shown],
  );
  const bounds = useMemo(() => {
    const drawn = committedLayout.bounds;
    const width = Math.max(drawn.width, LEAST_VIEW.width);
    const height = Math.max(drawn.height, LEAST_VIEW.height);
    // A board to work on keeps its first corner where it is as notes join it;
    // one that is only read stands in the middle of its frame.
    return editable
      ? { x: drawn.x, y: drawn.y, width, height }
      : {
          x: drawn.x - (width - drawn.width) / 2,
          y: drawn.y - (height - drawn.height) / 2,
          width,
          height,
        };
  }, [committedLayout, editable]);
  const fitViewport = useCallback(
    (): Viewport => ({ x: bounds.x, y: bounds.y, zoom: 1 }),
    [bounds.x, bounds.y],
  );
  const [viewport, setViewport] = useState<Viewport>(fitViewport);
  useEffect(() => setViewport(fitViewport()), [fitViewport]);
  const [selection, setSelection] = useState<Selection | undefined>(undefined);
  /** The item whose words are being written, on the item itself. */
  const [writing, setWriting] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string>();
  const [asking, setAsking] = useState(false);
  const markerScope = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | undefined>(undefined);
  const frameRef = useRef<number | undefined>(undefined);
  const viewWidth = Math.max(1, bounds.width);
  const viewHeight = Math.max(1, bounds.height);
  const viewBox = `${viewport.x} ${viewport.y} ${viewWidth / viewport.zoom} ${viewHeight / viewport.zoom}`;
  const fitScale = useBoardFitScale(svgRef, viewWidth, viewHeight);
  const boardStyle: CSSProperties & { readonly "--canvas-whiteboard-aspect": string } = {
    "--canvas-whiteboard-aspect": `${String(viewWidth)} / ${String(Math.min(viewHeight, viewWidth * 1.25))}`,
  };

  const selectedItem =
    selection?.kind === "item"
      ? block.items.find((item) => String(item.itemId) === selection.id)
      : undefined;
  const selectedSection =
    selection?.kind === "section"
      ? (block.sections ?? []).find((section) => String(section.sectionId) === selection.id)
      : undefined;

  // A pointer's move in board units. The board fits its view by width or by
  // height, whichever is tighter, and the workspace may scale it too, so the
  // move goes through the board's screen matrix; its offset cancels out of a
  // distance. Without one (a test DOM), the drawn box gives the tighter axis.
  const boardDistance = (dx: number, dy: number): WhiteboardPoint => {
    const svg = svgRef.current;
    if (svg === null) return { x: dx, y: dy };
    const matrix = typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
    if (matrix !== null) {
      const inverse = matrix.inverse();
      return { x: inverse.a * dx + inverse.c * dy, y: inverse.b * dx + inverse.d * dy };
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: dx, y: dy };
    const factor = Math.max(
      viewWidth / viewport.zoom / rect.width,
      viewHeight / viewport.zoom / rect.height,
    );
    return { x: dx * factor, y: dy * factor };
  };

  const zoomBy = useCallback(
    (factor: number) =>
      setViewport((current) => {
        const zoom = clampZoom(current.zoom * factor);
        const centreX = current.x + viewWidth / current.zoom / 2;
        const centreY = current.y + viewHeight / current.zoom / 2;
        return { zoom, x: centreX - viewWidth / zoom / 2, y: centreY - viewHeight / zoom / 2 };
      }),
    [viewWidth, viewHeight],
  );
  // React's wheel listeners are passive; a pinch or ctrl+wheel zooms the
  // board and a plain wheel keeps scrolling the page past it.
  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null || still) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [still, zoomBy]);
  useEffect(
    () => () => {
      if (frameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRef.current);
      }
    },
    [],
  );

  // A note takes the nearest free place, which a board zoomed in may not show:
  // it is brought into view once the board holds it.
  const addedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const added = committedLayout.items.find(
      (placed) => String(placed.item.itemId) === addedRef.current,
    )?.box;
    if (added === undefined) return;
    addedRef.current = undefined;
    setViewport((current) =>
      added.x >= current.x &&
      added.y >= current.y &&
      added.x + added.width <= current.x + viewWidth / current.zoom &&
      added.y + added.height <= current.y + viewHeight / current.zoom
        ? current
        : fitViewport(),
    );
  }, [committedLayout, fitViewport, viewHeight, viewWidth]);

  const save = (next: CanvasWhiteboardBlock, coalesce: string) => {
    if (editRuntime === undefined) return;
    setMessage(undefined);
    editRuntime.onUpdateBlock(next, `whiteboard-${coalesce}:${String(block.blockId)}`);
  };

  const moveItem = (id: string, to: WhiteboardPoint) => {
    const original = block.items.find((item) => String(item.itemId) === id);
    if (original === undefined || (original.x === to.x && original.y === to.y)) return;
    setOverrides(new Map([[id, to]]));
    save(moveWhiteboardItems(block, new Map([[id, to]])), "move");
  };

  const moveSection = (id: string, offset: WhiteboardPoint) => {
    if (offset.x === 0 && offset.y === 0) return;
    setSectionShift({ id, offset });
    save(moveWhiteboardSection(block, id, offset), "move");
  };

  const schedule = (apply: () => void) => {
    if (typeof requestAnimationFrame !== "function") {
      apply();
      return;
    }
    if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = undefined;
      apply();
    });
  };

  const startDrag = (
    event: PointerEvent<SVGElement>,
    kind: Drag["kind"],
    id: string | undefined,
    start: WhiteboardPoint,
  ) => {
    capturePointer(event);
    dragRef.current = {
      kind,
      ...(id === undefined ? {} : { id }),
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: start.x,
      startY: start.y,
      moved: false,
    };
  };

  const onItemPointerDown = (event: PointerEvent<SVGGElement>, item: CanvasWhiteboardItem) => {
    if (event.button !== 0 || still) return;
    event.stopPropagation();
    setSelection({ kind: "item", id: String(item.itemId) });
    if (!editable) return;
    startDrag(event, "item", String(item.itemId), { x: item.x, y: item.y });
  };

  const onSectionPointerDown = (event: PointerEvent<SVGGElement>, sectionId: string) => {
    if (event.button !== 0 || still) return;
    event.stopPropagation();
    setSelection({ kind: "section", id: sectionId });
    if (!editable) return;
    startDrag(event, "section", sectionId, { x: 0, y: 0 });
  };

  const onBackgroundPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (still || event.button !== 0) return;
    setSelection(undefined);
    startDrag(event, "pan", undefined, { x: viewport.x, y: viewport.y });
  };

  const dragOffset = (drag: Drag, event: PointerEvent<SVGElement>): WhiteboardPoint =>
    boardDistance(event.clientX - drag.startClientX, event.clientY - drag.startClientY);

  const onPointerMove = (event: PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    if (drag === undefined) return;
    const offset = dragOffset(drag, event);
    if (Math.abs(offset.x) + Math.abs(offset.y) > 0) drag.moved = true;
    if (drag.kind === "pan") {
      schedule(() =>
        setViewport((current) => ({
          ...current,
          x: drag.startX - offset.x,
          y: drag.startY - offset.y,
        })),
      );
    } else if (drag.kind === "item" && drag.id !== undefined) {
      const id = drag.id;
      schedule(() =>
        setOverrides(
          new Map([
            [id, { x: Math.round(drag.startX + offset.x), y: Math.round(drag.startY + offset.y) }],
          ]),
        ),
      );
    } else if (drag.kind === "section" && drag.id !== undefined) {
      const id = drag.id;
      schedule(() =>
        setSectionShift({ id, offset: { x: Math.round(offset.x), y: Math.round(offset.y) } }),
      );
    }
  };

  const onPointerUp = (event: PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = undefined;
    if (drag === undefined) return;
    releasePointer(event);
    if (!drag.moved || drag.id === undefined) return;
    // Read the gesture itself: a move and a release in one tick leave the
    // drawn state a frame behind.
    const offset = dragOffset(drag, event);
    if (drag.kind === "item") {
      moveItem(drag.id, {
        x: Math.round(drag.startX + offset.x),
        y: Math.round(drag.startY + offset.y),
      });
    } else if (drag.kind === "section") {
      moveSection(drag.id, { x: Math.round(offset.x), y: Math.round(offset.y) });
    }
  };

  const nudge = (event: KeyboardEvent<SVGGElement>): WhiteboardPoint | undefined => {
    const step = event.shiftKey ? KEYBOARD_NUDGE_LARGE : KEYBOARD_NUDGE;
    switch (event.key) {
      case "ArrowLeft":
        return { x: -step, y: 0 };
      case "ArrowRight":
        return { x: step, y: 0 };
      case "ArrowUp":
        return { x: 0, y: -step };
      case "ArrowDown":
        return { x: 0, y: step };
      default:
        return undefined;
    }
  };

  const write = (item: CanvasWhiteboardItem) => {
    if (!editable || item.type === "image") return;
    setSelection({ kind: "item", id: String(item.itemId) });
    setWriting(String(item.itemId));
  };

  const onItemKeyDown = (event: KeyboardEvent<SVGGElement>, item: CanvasWhiteboardItem) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelection({ kind: "item", id: String(item.itemId) });
      if (event.key === "Enter") write(item);
      return;
    }
    const delta = nudge(event);
    if (delta === undefined || !editable) return;
    event.preventDefault();
    moveItem(String(item.itemId), { x: item.x + delta.x, y: item.y + delta.y });
  };

  const onSectionKeyDown = (event: KeyboardEvent<SVGGElement>, sectionId: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelection({ kind: "section", id: sectionId });
      return;
    }
    const delta = nudge(event);
    if (delta === undefined || !editable) return;
    event.preventDefault();
    moveSection(sectionId, delta);
  };

  const onBoardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLTextAreaElement) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomBy(ZOOM_STEP);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomBy(1 / ZOOM_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      setViewport(fitViewport());
    } else if (event.key === "Escape") {
      setSelection(undefined);
    }
  };

  const finishWords = (itemId: string, words: string | undefined, keepFocus: boolean) => {
    setWriting(undefined);
    if (keepFocus) {
      svgRef.current?.querySelector<SVGGElement>(`[data-item-id="${CSS.escape(itemId)}"]`)?.focus();
    }
    if (words === undefined) return;
    const next = editWhiteboardItemText(block, itemId, words);
    if (next.items.some((item, index) => item !== block.items[index])) save(next, "words");
  };

  const addNote = () => {
    const added = addWhiteboardNote(
      block,
      {
        x: viewport.x + viewWidth / viewport.zoom / 2,
        y: viewport.y + viewHeight / viewport.zoom / 2,
      },
      "New note",
    );
    if (added === undefined) {
      setMessage("This board holds as many items as it can. Remove one to add a note.");
      return;
    }
    addedRef.current = added.itemId;
    save(added.block, "add");
    setSelection({ kind: "item", id: added.itemId });
    setWriting(added.itemId);
  };

  const removeSelected = () => {
    if (selectedItem === undefined) return;
    const next = removeWhiteboardItem(block, String(selectedItem.itemId));
    if (next === undefined) {
      setMessage("A board keeps at least one item.");
      return;
    }
    setSelection(undefined);
    save(next, "remove");
  };

  const turnSection = async (into: WhiteboardSectionKind) => {
    if (agentRuntime === undefined || selectedSection === undefined) return;
    setAsking(true);
    setMessage(undefined);
    try {
      const sent = await agentRuntime.turnSection({
        blockId: String(block.blockId),
        sectionId: String(selectedSection.sectionId),
        into,
      });
      setMessage(
        sent.status === "sent"
          ? `Asked the agent to turn “${selectedSection.label}” into ${into === "outline" ? "an outline" : `a ${into}`}.`
          : sent.message,
      );
    } catch {
      setMessage("The thread could not be asked. Try again.");
    } finally {
      setAsking(false);
    }
  };

  const outline = useMemo(
    () => whiteboardOutline(block, (imageBlockId) => pictures.blocks.get(imageBlockId)?.alt),
    [block, pictures.blocks],
  );
  const selectedId = selection?.id;
  const writingItem = editable
    ? layout.items.find(
        (placed) => placed.item.type !== "image" && String(placed.item.itemId) === writing,
      )
    : undefined;

  // Pictures draw first, below connectors, notes, and words, so a picture
  // never covers a note or a connector's label.
  const drawItem = (placed: WhiteboardPlacedItem) => {
    const id = String(placed.item.itemId);
    const tone =
      placed.item.type === "note" || placed.item.type === "shape" ? placed.item.tone : undefined;
    return (
      <g
        aria-label={itemName(placed.item, pictures)}
        className="canvas-whiteboard__item"
        data-item-id={id}
        data-selected={selectedId === id && selection?.kind === "item" ? "true" : "false"}
        data-tone={tone ?? "neutral"}
        data-type={placed.item.type}
        key={id}
        onDoubleClick={() => write(placed.item)}
        onKeyDown={(event) => onItemKeyDown(event, placed.item)}
        onPointerDown={(event) => onItemPointerDown(event, placed.item)}
        role="button"
        tabIndex={still ? -1 : 0}
      >
        <ItemShape placed={placed} />
        {placed.item.type === "image" ? (
          <ItemPicture
            picture={pictures.drawn.get(String(placed.item.imageBlockId))}
            placed={placed}
          />
        ) : null}
        {writing === id && editable ? null : <ItemWords placed={placed} />}
      </g>
    );
  };

  return (
    <div
      aria-label={block.title ?? "Whiteboard"}
      className="canvas-board canvas-whiteboard"
      data-editable={editable ? "true" : "false"}
      onKeyDown={onBoardKeyDown}
      role="group"
    >
      {block.title === undefined ? null : <p className="canvas-whiteboard__title">{block.title}</p>}
      {still ? null : (
        <div className="canvas-board__controls">
          <BoardZoomControls
            onFit={() => setViewport(fitViewport())}
            onZoomIn={() => zoomBy(ZOOM_STEP)}
            onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
            zoom={viewport.zoom * fitScale}
          >
            {editable ? (
              <OctantButton onClick={addNote} type="button" variant="ghost">
                <Plus aria-hidden="true" size={16} />
                Add note
              </OctantButton>
            ) : undefined}
          </BoardZoomControls>
        </div>
      )}
      <svg
        className="canvas-board__svg canvas-whiteboard__svg"
        onPointerCancel={onPointerUp}
        onPointerDown={onBackgroundPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={svgRef}
        role="presentation"
        style={boardStyle}
        viewBox={viewBox}
      >
        <defs>
          <marker
            className="canvas-whiteboard__arrowhead"
            id={`${markerScope}-arrow`}
            markerHeight={8}
            markerWidth={8}
            orient="auto-start-reverse"
            refX={9}
            refY={5}
            viewBox="0 0 10 10"
          >
            <path d="M0 0 L10 5 L0 10 Z" />
          </marker>
        </defs>
        {layout.sections.map(({ section, box }) => {
          const id = String(section.sectionId);
          return (
            <g
              aria-label={`Section ${section.label}`}
              className="canvas-whiteboard__section"
              data-selected={selectedId === id && selection?.kind === "section" ? "true" : "false"}
              data-tone={section.tone ?? "neutral"}
              key={id}
              onKeyDown={(event) => onSectionKeyDown(event, id)}
              onPointerDown={(event) => onSectionPointerDown(event, id)}
              role="button"
              tabIndex={still ? -1 : 0}
            >
              <rect
                className="canvas-whiteboard__section-area"
                height={box.height}
                rx={10}
                width={box.width}
                x={box.x}
                y={box.y}
              />
              <rect
                className="canvas-whiteboard__section-band"
                height={WHITEBOARD_SECTION_LABEL_BAND}
                width={box.width}
                x={box.x}
                y={box.y}
              />
              <text
                className="canvas-whiteboard__section-label"
                x={box.x + WHITEBOARD_PADDING}
                y={box.y + WHITEBOARD_SECTION_LABEL_BAND - 9}
              >
                {section.label}
              </text>
            </g>
          );
        })}
        {layout.items.filter((placed) => placed.item.type === "image").map(drawItem)}
        {layout.connectors.map(({ connector, from, to, mid }) => (
          <g className="canvas-whiteboard__connector" key={String(connector.connectorId)}>
            <line
              data-style={connector.style ?? "arrow"}
              markerEnd={connector.style === "line" ? undefined : `url(#${markerScope}-arrow)`}
              x1={from.x}
              x2={to.x}
              y1={from.y}
              y2={to.y}
            />
            {connector.label === undefined ? null : (
              <text className="canvas-whiteboard__connector-label" x={mid.x} y={mid.y + 4}>
                {connector.label}
              </text>
            )}
          </g>
        ))}
        {layout.items.filter((placed) => placed.item.type !== "image").map(drawItem)}
        {writingItem === undefined ? null : (
          <ItemEditor
            key={writing}
            onDone={(words, keepFocus) =>
              finishWords(String(writingItem.item.itemId), words, keepFocus)
            }
            placed={writingItem}
          />
        )}
      </svg>
      {selectedItem === undefined || !editable ? null : (
        <div
          aria-labelledby={`${markerScope}-picked`}
          className="canvas-whiteboard__panel canvas-whiteboard__picked"
          role="group"
        >
          <span className="canvas-whiteboard__panel-label" id={`${markerScope}-picked`}>
            {itemName(selectedItem, pictures)}
          </span>
          {selectedItem.type === "image" ? null : (
            <OctantButton
              disabled={writingItem !== undefined}
              onClick={() => write(selectedItem)}
              type="button"
              variant="ghost"
            >
              {selectedItem.type === "shape" ? "Edit label" : "Edit words"}
            </OctantButton>
          )}
          <OctantButton
            disabled={block.items.length <= 1}
            onClick={removeSelected}
            type="button"
            variant="ghost"
          >
            Remove from board
          </OctantButton>
        </div>
      )}
      {selectedSection === undefined || agentRuntime === undefined ? null : (
        <div
          aria-label={`Turn ${selectedSection.label} into`}
          className="canvas-whiteboard__panel canvas-whiteboard__turn"
          role="group"
        >
          <span className="canvas-whiteboard__panel-label">
            Turn “{selectedSection.label}” into
          </span>
          <div className="canvas-whiteboard__panel-actions">
            {SECTION_KINDS.map(({ kind, name }) => (
              <OctantButton
                disabled={asking}
                key={kind}
                onClick={() => void turnSection(kind)}
                type="button"
                variant="secondary"
              >
                {name}
              </OctantButton>
            ))}
          </div>
        </div>
      )}
      {message === undefined && editRuntime?.errorMessage === undefined ? null : (
        <p className="canvas-whiteboard__message" role="status">
          {message ?? editRuntime?.errorMessage}
        </p>
      )}
      <OctantCollapsible className="canvas-whiteboard__outline" summary="Board as a list">
        {outline.groups.map((group) => (
          <section key={group.sectionId ?? "loose"}>
            <h4>{group.label ?? "Elsewhere on the board"}</h4>
            <ul>
              {group.entries.map((entry, index) => (
                <li key={index}>{entry}</li>
              ))}
            </ul>
          </section>
        ))}
        {outline.links.length === 0 ? null : (
          <section>
            <h4>Connections</h4>
            <ul>
              {outline.links.map((link, index) => (
                <li key={index}>{link}</li>
              ))}
            </ul>
          </section>
        )}
      </OctantCollapsible>
    </div>
  );
}
