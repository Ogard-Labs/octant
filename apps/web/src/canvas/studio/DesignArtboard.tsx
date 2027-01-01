import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type {
  CanvasDesignBlock,
  CanvasDesignFontFaceResolution,
  CanvasDesignFrame,
  CanvasFlowTransition,
} from "@octant/contracts/canvas";
import { canvasEntranceCaption, ensureDesignLayerIds, type CanvasEntrances } from "@octant/domain";
import { Link } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import {
  designDocument,
  designFrameDimensions,
  type DesignFrameThemeValues,
} from "../blocks/designDocument";
import { installFrameFonts } from "../blocks/designFrameFonts";
import type {
  StudioDistanceGuide,
  StudioElementRect,
  StudioMark,
  StudioMarkKind,
  StudioPick,
  StudioSelection,
  StudioTool,
} from "./studioTypes";

export interface StudioComputedPosition {
  readonly position: string;
  readonly left: string;
  readonly top: string;
  readonly marginLeft: string;
  readonly marginTop: string;
}

export interface StudioLayerTransform {
  readonly resizeSupported: boolean;
  readonly moveSupported: boolean;
}

const TRANSFORM_EPSILON = 1e-4;

function isEditableFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
}
const ZERO_ANGLE_RE = /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:deg|rad|grad|turn)?$/i;
const ZERO_LENGTH_RE = /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:px|em|rem|%|vw|vh|cm|mm|in|pt|pc)?$/i;

function isUnitScaleFactor(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) {
    const num = Number(trimmed.slice(0, -1));
    return Number.isFinite(num) && Math.abs(num / 100 - 1) <= TRANSFORM_EPSILON;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) && Math.abs(num - 1) <= TRANSFORM_EPSILON;
}

/**
 * True only when the element's computed CSS transform, individual transform
 * properties, and zoom are strictly identity. Any scale, rotation, skew, 3D
 * transform, or non-zero translation (which browsers collapse into a pixel
 * matrix indistinguishable from size-dependent `%` translations or origins)
 * makes drag-resize bounds ambiguous in layout CSS coordinates.
 */
function hasIdentityTransform(computed: CSSStyleDeclaration): boolean {
  const rotateRaw = computed.rotate?.trim() ?? "";
  if (
    rotateRaw.length > 0 &&
    rotateRaw.toLowerCase() !== "none" &&
    !ZERO_ANGLE_RE.test(rotateRaw)
  ) {
    return false;
  }

  const scaleRaw = computed.scale?.trim() ?? "";
  if (scaleRaw.length > 0 && scaleRaw.toLowerCase() !== "none") {
    const parts = scaleRaw.split(/\s+/);
    if (parts.length < 1 || parts.length > 3 || !parts.every(isUnitScaleFactor)) {
      return false;
    }
  }

  const translateRaw = computed.translate?.trim() ?? "";
  if (translateRaw.length > 0 && translateRaw.toLowerCase() !== "none") {
    const parts = translateRaw.split(/\s+/);
    if (parts.length < 1 || parts.length > 3 || !parts.every((part) => ZERO_LENGTH_RE.test(part))) {
      return false;
    }
  }

  const transformRaw = computed.transform?.trim() ?? "";
  if (transformRaw.length > 0 && transformRaw.toLowerCase() !== "none") {
    const fnRe = /([a-zA-Z0-9]+)\(([^()]*)\)/g;
    let cursor = 0;
    let matchedAny = false;
    for (const match of transformRaw.matchAll(fnRe)) {
      const start = match.index ?? 0;
      if (transformRaw.slice(cursor, start).trim().length > 0) return false;
      cursor = start + match[0].length;
      matchedAny = true;
      const fnName = (match[1] ?? "").toLowerCase();
      const args = (match[2] ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);

      if (fnName === "matrix") {
        if (args.length !== 6) return false;
        const m = args.map((arg) => Number(arg));
        if (m.some((num) => !Number.isFinite(num))) return false;
        const expected = [1, 0, 0, 1, 0, 0] as const;
        if (expected.some((val, idx) => Math.abs((m[idx] ?? 0) - val) > TRANSFORM_EPSILON)) {
          return false;
        }
      } else if (fnName === "matrix3d") {
        if (args.length !== 16) return false;
        const m = args.map((arg) => Number(arg));
        if (m.some((num) => !Number.isFinite(num))) return false;
        const expected = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
        if (expected.some((val, idx) => Math.abs((m[idx] ?? 0) - val) > TRANSFORM_EPSILON)) {
          return false;
        }
      } else if (
        fnName === "scale" ||
        fnName === "scalex" ||
        fnName === "scaley" ||
        fnName === "scalez" ||
        fnName === "scale3d"
      ) {
        if (args.length === 0 || !args.every(isUnitScaleFactor)) return false;
      } else if (
        fnName === "translate" ||
        fnName === "translatex" ||
        fnName === "translatey" ||
        fnName === "translatez" ||
        fnName === "translate3d"
      ) {
        if (args.length === 0 || !args.every((arg) => ZERO_LENGTH_RE.test(arg))) return false;
      } else if (
        fnName === "rotate" ||
        fnName === "rotatex" ||
        fnName === "rotatey" ||
        fnName === "rotatez" ||
        fnName === "skew" ||
        fnName === "skewx" ||
        fnName === "skewy"
      ) {
        if (args.length === 0 || !args.every((arg) => ZERO_ANGLE_RE.test(arg))) return false;
      } else {
        return false;
      }
    }
    if (!matchedAny || transformRaw.slice(cursor).trim().length > 0) return false;
  }

  const zoomRaw = (computed as CSSStyleDeclaration & { readonly zoom?: string }).zoom?.trim() ?? "";
  if (zoomRaw.length > 0 && zoomRaw.toLowerCase() !== "normal" && !isUnitScaleFactor(zoomRaw)) {
    return false;
  }

  return true;
}

export function readLayerTransform(
  iframe: HTMLIFrameElement | null,
  layerId: string,
): StudioLayerTransform {
  const doc = iframe?.contentDocument;
  const view = iframe?.contentWindow;
  const el = doc?.querySelector(`[data-octant-id="${CSS.escape(layerId)}"]`) ?? null;
  if (el === null || view === null || view === undefined) {
    return { resizeSupported: true, moveSupported: true };
  }
  const selfIdentity = hasIdentityTransform(view.getComputedStyle(el));
  let ancestorsIdentity = true;
  let ancestor = el.parentElement;
  while (ancestor !== null) {
    if (!hasIdentityTransform(view.getComputedStyle(ancestor))) {
      ancestorsIdentity = false;
      break;
    }
    ancestor = ancestor.parentElement;
  }
  return {
    resizeSupported: ancestorsIdentity && selfIdentity,
    moveSupported: ancestorsIdentity,
  };
}

export function readComputedLayerPosition(
  iframe: HTMLIFrameElement | null,
  layerId: string,
): StudioComputedPosition | undefined {
  const doc = iframe?.contentDocument;
  const view = iframe?.contentWindow;
  const el = doc?.querySelector(`[data-octant-id="${CSS.escape(layerId)}"]`) ?? null;
  if (el === null || view === null || view === undefined) return undefined;
  const computed = view.getComputedStyle(el);
  return {
    position: computed.position,
    left: computed.left,
    top: computed.top,
    marginLeft: computed.marginLeft,
    marginTop: computed.marginTop,
  };
}

/**
 * Prototype's connections while its tab is open: the selected layer carries a
 * handle that is dragged to the frame a click on it opens, or pressed and then
 * the frame chosen, and each frame a link with motion reaches names that
 * motion in its caption.
 */
export interface StudioPrototypeConnect {
  /** The motions links reach each frame with (`designFrameEntrances`). */
  readonly entrances: CanvasEntrances;
  /** Links a layer of one frame to another frame, with the `link` layer edit. */
  readonly onLink: (frameId: string, layerId: string, toFrameId: string) => void;
  /** Told when a link starts and stops being drawn, so Studio leaves Escape to it. */
  readonly onDrawing?: (drawing: boolean) => void;
  /** What a layer of the open frame is called, in the words of its row under Layers. */
  readonly calledLayer: (layerId: string) => string;
}

/** A link being drawn from a layer: where its line starts and where the pointer is. */
interface StudioConnecting {
  readonly frameId: string;
  readonly layerId: string;
  /** The handle's centre and the pointer, in the viewport's pixels. */
  readonly start: StudioPoint;
  readonly pointer?: StudioPoint;
  /** The frame under the pointer that a release would link to. */
  readonly target?: string;
  /** Set once the pointer moved while pressed, so a release decides. */
  readonly dragging: boolean;
}

/** How far from its centre a link's line starts: past the handle's corner and its ring. */
const CONNECT_LINE_START = 16;

/**
 * Where the line of a link being drawn leaves its handle, toward the pointer;
 * nothing while the pointer is still on the handle. The line is painted over
 * the board, so one from the centre struck out the handle's own mark.
 */
function connectLineStart(start: StudioPoint, pointer: StudioPoint): StudioPoint | undefined {
  const length = Math.hypot(pointer.x - start.x, pointer.y - start.y);
  if (length <= CONNECT_LINE_START) return undefined;
  const part = CONNECT_LINE_START / length;
  return {
    x: start.x + (pointer.x - start.x) * part,
    y: start.y + (pointer.y - start.y) * part,
  };
}

/** The frame of the artboard under a point, other than the one a link starts in. */
function studioFrameAt(clientX: number, clientY: number, from: string): string | undefined {
  if (typeof document.elementsFromPoint !== "function") return undefined;
  for (const element of document.elementsFromPoint(clientX, clientY)) {
    const frameId = element.closest("[data-studio-frame]")?.getAttribute("data-studio-frame");
    if (frameId !== null && frameId !== undefined) return frameId === from ? undefined : frameId;
  }
  return undefined;
}

export interface DesignArtboardProps {
  readonly block: CanvasDesignBlock;
  readonly theme?: DesignFrameThemeValues;
  readonly assetUrls: ReadonlyMap<string, string>;
  readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
  readonly tool: StudioTool;
  readonly zoom: number;
  readonly pan: { readonly x: number; readonly y: number };
  readonly selection: StudioSelection;
  readonly hoveredLayerId?: string;
  readonly agentEditing?: boolean;
  readonly readOnly?: boolean;
  readonly shortcutsActive?: boolean;
  readonly onViewportSize?: (size: { readonly width: number; readonly height: number }) => void;
  readonly onPanChange: (next: { readonly x: number; readonly y: number }) => void;
  readonly onZoomChange: (next: number) => void;
  readonly onSelect: (selection: StudioSelection) => void;
  readonly onHoverLayer: (layerId: string | undefined) => void;
  readonly onCommitInlineText: (frameId: string, layerId: string, text: string) => void;
  readonly onResizeLayer: (
    frameId: string,
    layerId: string,
    width: number | undefined,
    height: number | undefined,
    dx?: number,
    dy?: number,
    computedPosition?: StudioComputedPosition,
  ) => void;
  readonly onMoveLayerPosition?: (
    frameId: string,
    layerId: string,
    dx: number,
    dy: number,
    computedPosition?: StudioComputedPosition,
  ) => void;
  readonly onInsertElementAt: (
    frameId: string,
    parentId: string | undefined,
    kind: "box" | "text",
    /** Where the person drew the box, in the frame's own pixels. */
    drawn?: StudioElementRect,
  ) => void;
  readonly onCommentAt?: (frameId: string, layerId: string | undefined, label: string) => void;
  readonly registerDraftCommitter?: (commit: () => void) => () => void;
  /** What the person picked to send to the agent, drawn over the frames. */
  readonly picks?: ReadonlyArray<StudioPick>;
  /** Marks drawn over the frames; they are never written into the design. */
  readonly marks?: ReadonlyArray<StudioMark>;
  readonly markKind?: StudioMarkKind;
  /** Shift-click, a frame caption, or the lasso picks; `additive` keeps earlier picks. */
  readonly onPick?: (pick: StudioPick, additive: boolean) => void;
  readonly onMark?: (mark: StudioMark) => void;
  /** Widths the selected frame is also shown at, beside it. */
  readonly responsiveWidths?: ReadonlyArray<number>;
  /** Prototype's connections, while its tab is open. */
  readonly prototype?: StudioPrototypeConnect;
}

type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_HANDLES: ReadonlyArray<ResizeHandle> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const NO_PICKS: ReadonlyArray<StudioPick> = [];
const NO_MARKS: ReadonlyArray<StudioMark> = [];
const NO_RECTS: ReadonlyMap<string, StudioElementRect> = new Map();
const NO_WIDTHS: ReadonlyArray<number> = [];

/** The most layers one region or mark names; past this the agent gets the region alone. */
const MAX_COVERED_LAYERS = 24;
/** The most points a scribble keeps; a longer stroke is thinned evenly. */
const MAX_MARK_POINTS = 64;

interface StudioPoint {
  readonly x: number;
  readonly y: number;
}

function boundsOf(points: ReadonlyArray<StudioPoint>): StudioElementRect {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** A stroke thinned to at most `MAX_MARK_POINTS`, keeping its ends, in whole pixels. */
export function thinStudioStroke(points: ReadonlyArray<StudioPoint>): ReadonlyArray<StudioPoint> {
  const rounded = points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }));
  if (rounded.length <= MAX_MARK_POINTS) return rounded;
  const step = (rounded.length - 1) / (MAX_MARK_POINTS - 1);
  return Array.from({ length: MAX_MARK_POINTS }, (_, index) => {
    const point = rounded[Math.round(index * step)];
    return point ?? { x: 0, y: 0 };
  });
}

/**
 * The layers a region holds whole, outermost first: a layer inside another
 * covered layer is named by its parent. Rects are frame pixels.
 */
export function studioLayersWithin(
  doc: Document | null | undefined,
  rect: StudioElementRect,
): ReadonlyArray<string> {
  if (doc === null || doc === undefined) return [];
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  const inside: Element[] = [];
  for (const element of Array.from(doc.querySelectorAll("[data-octant-id]"))) {
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    if (
      box.left >= rect.left - 1 &&
      box.top >= rect.top - 1 &&
      box.right <= right + 1 &&
      box.bottom <= bottom + 1
    ) {
      inside.push(element);
    }
  }
  return inside
    .filter((element) => !inside.some((other) => other !== element && other.contains(element)))
    .slice(0, MAX_COVERED_LAYERS)
    .flatMap((element) => {
      const id = element.getAttribute("data-octant-id");
      return id === null || id === "" ? [] : [id];
    });
}

function studioLayerAt(doc: Document | null | undefined, point: StudioPoint): string | undefined {
  if (doc === null || doc === undefined || typeof doc.elementFromPoint !== "function") {
    return undefined;
  }
  const hit = doc.elementFromPoint(point.x, point.y);
  return hit?.closest("[data-octant-id]")?.getAttribute("data-octant-id") ?? undefined;
}

function newMarkId(): string {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `mark-${String(Date.now())}-${String(Math.round(Math.random() * 1e6))}`;
}

function computeDistanceGuides(
  a: StudioElementRect,
  b: StudioElementRect,
): ReadonlyArray<StudioDistanceGuide> {
  const guides: Array<StudioDistanceGuide> = [];
  const aRight = a.left + a.width;
  const aBottom = a.top + a.height;
  const bRight = b.left + b.width;
  const bBottom = b.top + b.height;
  const midY = (Math.max(a.top, b.top) + Math.min(aBottom, bBottom)) / 2;
  const midX = (Math.max(a.left, b.left) + Math.min(aRight, bRight)) / 2;

  if (b.left > aRight) {
    const distance = Math.round(b.left - aRight);
    guides.push({
      orientation: "horizontal",
      x: aRight,
      y: Number.isFinite(midY) ? midY : a.top + a.height / 2,
      length: distance,
      distance,
    });
  } else if (a.left > bRight) {
    const distance = Math.round(a.left - bRight);
    guides.push({
      orientation: "horizontal",
      x: bRight,
      y: Number.isFinite(midY) ? midY : a.top + a.height / 2,
      length: distance,
      distance,
    });
  }

  if (b.top > aBottom) {
    const distance = Math.round(b.top - aBottom);
    guides.push({
      orientation: "vertical",
      x: Number.isFinite(midX) ? midX : a.left + a.width / 2,
      y: aBottom,
      length: distance,
      distance,
    });
  } else if (a.top > bBottom) {
    const distance = Math.round(a.top - bBottom);
    guides.push({
      orientation: "vertical",
      x: Number.isFinite(midX) ? midX : a.left + a.width / 2,
      y: bBottom,
      length: distance,
      distance,
    });
  }
  return guides;
}

export function DesignArtboard({
  block,
  theme,
  assetUrls,
  resolvedFonts,
  tool,
  zoom,
  pan,
  selection,
  hoveredLayerId,
  agentEditing = false,
  readOnly = false,
  shortcutsActive = true,
  onViewportSize,
  onPanChange,
  onZoomChange,
  onSelect,
  onHoverLayer,
  onCommitInlineText,
  onResizeLayer,
  onMoveLayerPosition,
  onInsertElementAt,
  onCommentAt,
  registerDraftCommitter,
  picks = NO_PICKS,
  marks = NO_MARKS,
  markKind = "arrow",
  onPick,
  onMark,
  responsiveWidths = NO_WIDTHS,
  prototype,
}: DesignArtboardProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const connectMarker = useId();
  const [connecting, setConnecting] = useState<StudioConnecting | undefined>(undefined);
  const connectingRef = useRef(connecting);
  connectingRef.current = connecting;
  // Where the handle was pressed, so a press that never moves chooses by click.
  const connectPressRef = useRef<StudioPoint | undefined>(undefined);
  const swallowClickRef = useRef(false);
  const linkFrom = prototype?.onLink;
  const canConnect =
    linkFrom !== undefined && !readOnly && block.runsScript !== true && tool === "select";
  const viewportPoint = (clientX: number, clientY: number): StudioPoint => {
    const rect = viewportRef.current?.getBoundingClientRect();
    return rect === undefined
      ? { x: clientX, y: clientY }
      : { x: clientX - rect.left, y: clientY - rect.top };
  };
  const beginConnect = (
    frameId: string,
    layerId: string,
    handle: HTMLElement,
    pressedAt?: StudioPoint,
  ) => {
    const box = handle.getBoundingClientRect();
    connectPressRef.current = pressedAt;
    setConnecting({
      frameId,
      layerId,
      start: viewportPoint(box.left + box.width / 2, box.top + box.height / 2),
      dragging: false,
    });
  };
  const finishConnect = (target: string | undefined) => {
    const current = connectingRef.current;
    connectPressRef.current = undefined;
    setConnecting(undefined);
    if (current !== undefined && target !== undefined) {
      linkFrom?.(current.frameId, current.layerId, target);
    }
  };
  // Leaving Prototype, or the select tool, ends a link half drawn.
  useEffect(() => {
    if (!canConnect) setConnecting(undefined);
  }, [canConnect]);
  // Escape ends it. Studio is told a link is being drawn, so it leaves the
  // key alone rather than reading it as clearing the selection.
  const isConnecting = connecting !== undefined;
  const onDrawing = prototype?.onDrawing;
  useEffect(() => {
    if (!isConnecting) return;
    onDrawing?.(true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      connectPressRef.current = undefined;
      setConnecting(undefined);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      onDrawing?.(false);
    };
  }, [isConnecting, onDrawing]);
  const moveConnect = (event: PointerEvent<HTMLElement>): boolean => {
    const current = connectingRef.current;
    if (current === undefined) return false;
    const pressedAt = connectPressRef.current;
    const dragging =
      current.dragging ||
      (pressedAt !== undefined &&
        (event.buttons & 1) === 1 &&
        Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) >= 4);
    const target = studioFrameAt(event.clientX, event.clientY, current.frameId);
    setConnecting({
      frameId: current.frameId,
      layerId: current.layerId,
      start: current.start,
      pointer: viewportPoint(event.clientX, event.clientY),
      dragging,
      ...(target === undefined ? {} : { target }),
    });
    return true;
  };
  const releaseConnect = (event: PointerEvent<HTMLElement>) => {
    const current = connectingRef.current;
    connectPressRef.current = undefined;
    if (current === undefined) return;
    // A press that never moved waits for a frame to be chosen.
    if (!current.dragging) return;
    swallowClickRef.current = true;
    finishConnect(studioFrameAt(event.clientX, event.clientY, current.frameId));
  };
  // While a frame is being chosen, a press on one links to it and a press
  // anywhere else ends the choice; neither reaches the frame beneath.
  const handleViewportPointerDownCapture = (event: PointerEvent<HTMLDivElement>) => {
    // A click swallowed after one press never outlives the next press.
    swallowClickRef.current = false;
    const current = connectingRef.current;
    if (current === undefined) return;
    const pressed = event.target instanceof Element ? event.target : null;
    if (pressed?.closest("[data-connect-handle], [data-connect-here]") !== null) return;
    event.preventDefault();
    event.stopPropagation();
    swallowClickRef.current = true;
    finishConnect(studioFrameAt(event.clientX, event.clientY, current.frameId));
  };
  const [spacePressed, setSpacePressed] = useState(false);
  const [altPressed, setAltPressed] = useState(false);
  const [isPanningDrag, setIsPanningDrag] = useState(false);
  const panDrag = useRef<{
    readonly startX: number;
    readonly startY: number;
    readonly originX: number;
    readonly originY: number;
  } | null>(null);

  useEffect(() => {
    const element = viewportRef.current;
    if (element === null || onViewportSize === undefined) return;
    const report = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onViewportSize({ width: rect.width, height: rect.height });
      }
    };
    report();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onViewportSize]);

  useEffect(() => {
    if (!shortcutsActive) {
      setSpacePressed(false);
      setAltPressed(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableFocus(event.target)) return;
      if (event.code === "Space") setSpacePressed(true);
      if (event.key === "Alt") setAltPressed(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePressed(false);
      if (event.key === "Alt") setAltPressed(false);
    };
    const onBlur = () => {
      setSpacePressed(false);
      setAltPressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [shortcutsActive]);

  const panningMode = tool === "hand" || spacePressed;

  const handleViewportPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!panningMode && event.button !== 1) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsPanningDrag(true);
    panDrag.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
    };
  };

  const panFrameRef = useRef<number | undefined>(undefined);
  const pendingPanRef = useRef<{ readonly x: number; readonly y: number } | undefined>(undefined);

  useEffect(
    () => () => {
      if (panFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(panFrameRef.current);
      }
      panFrameRef.current = undefined;
      pendingPanRef.current = undefined;
    },
    [],
  );

  const handleViewportPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (moveConnect(event)) return;
    if (panDrag.current === null) return;
    const next = {
      x: panDrag.current.originX + (event.clientX - panDrag.current.startX),
      y: panDrag.current.originY + (event.clientY - panDrag.current.startY),
    };
    pendingPanRef.current = next;
    if (typeof requestAnimationFrame !== "function") {
      pendingPanRef.current = undefined;
      onPanChange(next);
      return;
    }
    if (panFrameRef.current !== undefined) return;
    panFrameRef.current = requestAnimationFrame(() => {
      panFrameRef.current = undefined;
      const latest = pendingPanRef.current;
      pendingPanRef.current = undefined;
      if (latest !== undefined) onPanChange(latest);
    });
  };

  const handleViewportPointerUp = () => {
    if (panFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(panFrameRef.current);
      panFrameRef.current = undefined;
    }
    const latest = pendingPanRef.current;
    pendingPanRef.current = undefined;
    if (latest !== undefined) onPanChange(latest);
    panDrag.current = null;
    setIsPanningDrag(false);
  };

  const wheelStateRef = useRef({ zoom, pan, onZoomChange, onPanChange });
  wheelStateRef.current = { zoom, pan, onZoomChange, onPanChange };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    // Register wheel non-passively so pinch/Ctrl-wheel zoom can prevent browser
    // page zoom cleanly instead of being ignored inside React's passive handler.
    const onWheel = (event: globalThis.WheelEvent) => {
      const current = wheelStateRef.current;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const delta = event.deltaY < 0 ? 0.1 : -0.1;
        const next = Math.min(3, Math.max(0.15, Math.round((current.zoom + delta) * 100) / 100));
        current.onZoomChange(next);
        return;
      }
      current.onPanChange({
        x: current.pan.x - event.deltaX,
        y: current.pan.y - event.deltaY,
      });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, []);

  const lineStart =
    connecting?.pointer === undefined
      ? undefined
      : connectLineStart(connecting.start, connecting.pointer);
  return (
    <div
      className="design-studio__viewport"
      data-pan-active={isPanningDrag ? "true" : "false"}
      data-panning={panningMode ? "true" : "false"}
      data-testid="design-studio-artboard"
      data-connecting={connecting === undefined ? undefined : "true"}
      data-tool={tool}
      onClickCapture={(event) => {
        if (!swallowClickRef.current) return;
        swallowClickRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerCancel={handleViewportPointerUp}
      onPointerDown={handleViewportPointerDown}
      onPointerDownCapture={handleViewportPointerDownCapture}
      onPointerMove={handleViewportPointerMove}
      onPointerUp={handleViewportPointerUp}
      ref={viewportRef}
    >
      <div
        className="design-studio__stage"
        style={
          {
            transform: `translate(${String(pan.x)}px, ${String(pan.y)}px) scale(${String(zoom)})`,
            // The frame's caption undoes the zoom, so it reads at the app's
            // caption size however far the canvas is zoomed out.
            "--design-studio-zoom": String(zoom),
          } as CSSProperties
        }
      >
        {block.frames.flatMap((frame) => {
          const frameId = String(frame.frameId);
          const isSelectedFrame = selection.frameId === frameId;
          // The selected frame is also drawn at each responsive width, after
          // itself; a selection made in one of those copies names its width.
          const widths: ReadonlyArray<number | undefined> = isSelectedFrame
            ? [undefined, ...responsiveWidths]
            : [undefined];
          const framePicks = picks.filter((pick) => pick.frameId === frameId);
          const frameMarks = marks.filter((mark) => mark.frameId === frameId);
          return widths.map((width) => {
            const inThisCopy = isSelectedFrame && selection.width === width;
            const frameSelectedLayerId = inThisCopy ? selection.layerId : undefined;
            const frameHoveredLayerId = inThisCopy ? hoveredLayerId : undefined;
            const entrance = width === undefined ? prototype?.entrances.get(frameId) : undefined;
            const connectRole =
              connecting === undefined || width !== undefined
                ? undefined
                : connecting.frameId === frameId
                  ? ("source" as const)
                  : connecting.target === frameId
                    ? ("target" as const)
                    : ("candidate" as const);
            return (
              <StudioFrameCanvas
                agentEditing={agentEditing}
                altPressed={altPressed}
                assetUrls={assetUrls}
                block={block}
                frame={frame}
                key={width === undefined ? frameId : `${frameId}@${String(width)}`}
                marks={width === undefined ? frameMarks : NO_MARKS}
                markKind={markKind}
                panningMode={panningMode}
                picks={width === undefined ? framePicks : NO_PICKS}
                readOnly={readOnly}
                selected={inThisCopy}
                tool={
                  width === undefined ? tool : tool === "lasso" || tool === "mark" ? "select" : tool
                }
                zoom={zoom}
                onCommitInlineText={onCommitInlineText}
                onHoverLayer={onHoverLayer}
                onInsertElementAt={onInsertElementAt}
                onResizeLayer={onResizeLayer}
                onSelect={width === undefined ? onSelect : (next) => onSelect({ ...next, width })}
                {...(width === undefined ? {} : { widthOverride: width })}
                {...(onMoveLayerPosition === undefined ? {} : { onMoveLayerPosition })}
                {...(frameHoveredLayerId === undefined
                  ? {}
                  : { hoveredLayerId: frameHoveredLayerId })}
                {...(frameSelectedLayerId === undefined
                  ? {}
                  : { selectedLayerId: frameSelectedLayerId })}
                {...(onCommentAt === undefined || width !== undefined ? {} : { onCommentAt })}
                {...(onPick === undefined || width !== undefined ? {} : { onPick })}
                {...(onMark === undefined || width !== undefined ? {} : { onMark })}
                {...(registerDraftCommitter === undefined ? {} : { registerDraftCommitter })}
                {...(resolvedFonts === undefined ? {} : { resolvedFonts })}
                {...(theme === undefined ? {} : { theme })}
                {...(entrance === undefined ? {} : { entrance })}
                {...(connectRole === undefined ? {} : { connectRole })}
                {...(connectRole === "candidate" || connectRole === "target"
                  ? { onConnectHere: () => finishConnect(frameId) }
                  : {})}
                {...(canConnect && prototype !== undefined && width === undefined
                  ? {
                      calledLayer: prototype.calledLayer,
                      onConnectStart: (
                        layerId: string,
                        handle: HTMLElement,
                        pressedAt?: StudioPoint,
                        fromKey?: boolean,
                      ) => {
                        // The click that follows a press keeps the choice open;
                        // the key that pressed the handle again ends it.
                        const current = connectingRef.current;
                        if (
                          pressedAt === undefined &&
                          current?.frameId === frameId &&
                          current.layerId === layerId
                        ) {
                          if (fromKey === true) finishConnect(undefined);
                          return;
                        }
                        beginConnect(frameId, layerId, handle, pressedAt);
                      },
                      onConnectRelease: releaseConnect,
                    }
                  : {})}
              />
            );
          });
        })}
      </div>
      {connecting === undefined ? null : (
        <>
          <p className="design-studio__connect-hint octant-glass" role="status">
            {`“${prototype?.calledLayer(connecting.layerId) ?? connecting.layerId}”: drop the link on a frame, or choose Link here. Esc cancels.`}
          </p>
          {connecting.pointer === undefined || lineStart === undefined ? null : (
            <svg aria-hidden="true" className="design-studio__connect-line">
              <defs>
                <marker
                  id={connectMarker}
                  markerHeight={8}
                  markerWidth={8}
                  orient="auto-start-reverse"
                  refX={9}
                  refY={5}
                  viewBox="0 0 10 10"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" />
                </marker>
              </defs>
              <line
                markerEnd={`url(#${connectMarker})`}
                x1={lineStart.x}
                x2={connecting.pointer.x}
                y1={lineStart.y}
                y2={connecting.pointer.y}
              />
            </svg>
          )}
        </>
      )}
    </div>
  );
}

function StudioFrameCanvas({
  block,
  frame,
  theme,
  assetUrls,
  resolvedFonts,
  tool,
  zoom,
  panningMode,
  readOnly,
  altPressed,
  selected,
  selectedLayerId,
  hoveredLayerId,
  agentEditing,
  onSelect,
  onHoverLayer,
  onCommitInlineText,
  onResizeLayer,
  onMoveLayerPosition,
  onInsertElementAt,
  onCommentAt,
  registerDraftCommitter,
  picks = NO_PICKS,
  marks = NO_MARKS,
  markKind = "arrow",
  onPick,
  onMark,
  widthOverride,
  entrance,
  connectRole,
  onConnectHere,
  onConnectStart,
  onConnectRelease,
  calledLayer,
}: {
  readonly block: CanvasDesignBlock;
  readonly frame: CanvasDesignFrame;
  readonly theme?: DesignFrameThemeValues;
  readonly assetUrls: ReadonlyMap<string, string>;
  readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
  readonly tool: StudioTool;
  readonly zoom: number;
  readonly panningMode: boolean;
  readonly readOnly: boolean;
  readonly altPressed: boolean;
  readonly selected: boolean;
  readonly selectedLayerId?: string;
  readonly hoveredLayerId?: string;
  readonly agentEditing: boolean;
  readonly onSelect: (selection: StudioSelection) => void;
  readonly onHoverLayer: (layerId: string | undefined) => void;
  readonly onCommitInlineText: (frameId: string, layerId: string, text: string) => void;
  readonly onResizeLayer: (
    frameId: string,
    layerId: string,
    width: number | undefined,
    height: number | undefined,
    dx?: number,
    dy?: number,
    computedPosition?: StudioComputedPosition,
  ) => void;
  readonly onMoveLayerPosition?: (
    frameId: string,
    layerId: string,
    dx: number,
    dy: number,
    computedPosition?: StudioComputedPosition,
  ) => void;
  readonly onInsertElementAt: (
    frameId: string,
    parentId: string | undefined,
    kind: "box" | "text",
    /** Where the person drew the box, in the frame's own pixels. */
    drawn?: StudioElementRect,
  ) => void;
  readonly onCommentAt?: (frameId: string, layerId: string | undefined, label: string) => void;
  readonly registerDraftCommitter?: (commit: () => void) => () => void;
  readonly picks?: ReadonlyArray<StudioPick>;
  readonly marks?: ReadonlyArray<StudioMark>;
  readonly markKind?: StudioMarkKind;
  readonly onPick?: (pick: StudioPick, additive: boolean) => void;
  readonly onMark?: (mark: StudioMark) => void;
  /** Draws this frame at a responsive width instead of its own. */
  readonly widthOverride?: number;
  /** The motions links move to this frame with, named in its caption. */
  readonly entrance?: ReadonlyArray<CanvasFlowTransition>;
  /** This frame's part in a link being drawn: where it starts, or where it may go. */
  readonly connectRole?: "source" | "candidate" | "target";
  /** Links the layer being connected to this frame. */
  readonly onConnectHere?: () => void;
  /** Starts a link from the selected layer; `pressedAt` is set when the pointer pressed. */
  readonly onConnectStart?: (
    layerId: string,
    handle: HTMLElement,
    pressedAt?: StudioPoint,
    fromKey?: boolean,
  ) => void;
  readonly calledLayer?: (layerId: string) => string;
  readonly onConnectRelease?: (event: PointerEvent<HTMLElement>) => void;
}) {
  const frameId = String(frame.frameId);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const markerId = useId();
  const ownDims = designFrameDimensions(block, frame);
  const dims =
    widthOverride === undefined ? ownDims : { width: widthOverride, height: ownDims.height };
  const [stroke, setStroke] = useState<
    | {
        readonly kind: "lasso" | "box" | StudioMarkKind;
        readonly points: ReadonlyArray<StudioPoint>;
      }
    | undefined
  >(undefined);
  const strokeRef = useRef(stroke);
  strokeRef.current = stroke;
  const [noteDraft, setNoteDraft] = useState<
    { readonly at: StudioPoint; readonly value: string } | undefined
  >(undefined);
  const [selectedRect, setSelectedRect] = useState<StudioElementRect | undefined>(undefined);
  const [selectedResizable, setSelectedResizable] = useState(true);
  const [hoveredRect, setHoveredRect] = useState<StudioElementRect | undefined>(undefined);
  // Each picked layer's box is read from the frame's layout with the other
  // overlays, so it is drawn once the page has loaded, not only if something
  // happens to draw the artboard again after that.
  const [pickRects, setPickRects] = useState<ReadonlyMap<string, StudioElementRect>>(NO_RECTS);
  const pickedLayerKey = JSON.stringify(
    picks.flatMap((pick) => (pick.kind === "layer" ? [pick.layerId] : [])),
  );
  const pickedLayerIds = useMemo(
    () => JSON.parse(pickedLayerKey) as ReadonlyArray<string>,
    [pickedLayerKey],
  );
  // The page whose layout the overlays were last read from, once it loaded.
  const [measuredPage, setMeasuredPage] = useState<string | undefined>(undefined);
  const [inlineEdit, setInlineEdit] = useState<
    | { readonly layerId: string; readonly value: string; readonly rect: StudioElementRect }
    | undefined
  >(undefined);
  const inlineEditRef = useRef(inlineEdit);
  inlineEditRef.current = inlineEdit;
  const [resizeDraft, setResizeDraft] = useState<StudioElementRect | undefined>(undefined);
  const [moveDraft, setMoveDraft] = useState<StudioElementRect | undefined>(undefined);
  const suppressNextClickRef = useRef(false);
  const inlineEditSettledRef = useRef(false);
  const moveState = useRef<{
    readonly layerId: string;
    readonly startX: number;
    readonly startY: number;
    readonly initial: StudioElementRect;
    readonly computedPosition?: StudioComputedPosition;
    moved: boolean;
  } | null>(null);
  const resizeState = useRef<{
    readonly handle: ResizeHandle;
    readonly startX: number;
    readonly startY: number;
    readonly initial: StudioElementRect;
    latest: StudioElementRect;
    readonly extraWidth: number;
    readonly extraHeight: number;
    readonly computedPosition?: StudioComputedPosition;
    readonly layerId: string;
  } | null>(null);

  const normalizedBlock = useMemo(() => {
    const ensured = ensureDesignLayerIds(frame.html);
    return {
      ...block,
      frames: [
        {
          ...frame,
          html: ensured.html,
          ...(widthOverride === undefined
            ? {}
            : { customSize: { width: widthOverride, height: ownDims.height } }),
        },
      ],
    };
  }, [block, frame, ownDims.height, widthOverride]);

  const srcDoc = useMemo(
    () =>
      designDocument(normalizedBlock, {
        frameIds: [frameId],
        ...(theme === undefined ? {} : { theme }),
        assetUrls,
      }),
    [assetUrls, frameId, normalizedBlock, theme],
  );

  const measureLayer = useCallback((layerId: string | undefined): StudioElementRect | undefined => {
    if (layerId === undefined) return undefined;
    const doc = iframeRef.current?.contentDocument;
    if (doc === null || doc === undefined) return undefined;
    const element = doc.querySelector(`[data-octant-id="${CSS.escape(layerId)}"]`);
    if (element === null) return undefined;
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
  }, []);

  const refreshOverlays = useCallback(() => {
    setSelectedRect(measureLayer(selectedLayerId));
    setSelectedResizable(
      selectedLayerId === undefined
        ? false
        : readLayerTransform(iframeRef.current, selectedLayerId).resizeSupported,
    );
    setHoveredRect(measureLayer(hoveredLayerId));
    const rects = new Map<string, StudioElementRect>();
    for (const layerId of pickedLayerIds) {
      const rect = measureLayer(layerId);
      if (rect !== undefined) rects.set(layerId, rect);
    }
    setPickRects(rects);
  }, [hoveredLayerId, measureLayer, pickedLayerIds, selectedLayerId]);

  useEffect(() => {
    refreshOverlays();
  }, [refreshOverlays, srcDoc]);

  useEffect(() => {
    let alive = true;
    if (iframeRef.current !== null) {
      void installFrameFonts(iframeRef.current, resolvedFonts).then((loaded) => {
        if (alive && loaded) refreshOverlays();
      });
    }
    return () => {
      alive = false;
    };
  }, [refreshOverlays, resolvedFonts]);

  useEffect(() => {
    if (readOnly) {
      inlineEditSettledRef.current = true;
      inlineEditRef.current = undefined;
      setInlineEdit(undefined);
    }
  }, [readOnly]);

  const prevFrameHtmlKeyRef = useRef(`${frameId}\u0000${frame.html}`);
  useEffect(() => {
    const nextKey = `${frameId}\u0000${frame.html}`;
    if (prevFrameHtmlKeyRef.current === nextKey) return;
    prevFrameHtmlKeyRef.current = nextKey;
    inlineEditSettledRef.current = true;
    inlineEditRef.current = undefined;
    setInlineEdit(undefined);
  }, [frame.html, frameId]);

  const hitTestLayer = (clientX: number, clientY: number): string | undefined => {
    const overlay = overlayRef.current;
    const doc = iframeRef.current?.contentDocument;
    if (
      overlay === null ||
      doc === null ||
      doc === undefined ||
      typeof doc.elementFromPoint !== "function"
    ) {
      return undefined;
    }
    const bounds = overlay.getBoundingClientRect();
    const localX = (clientX - bounds.left) / zoom;
    const localY = (clientY - bounds.top) / zoom;
    const hit = doc.elementFromPoint(localX, localY);
    const tagged = hit?.closest("[data-octant-id]") ?? null;
    return tagged?.getAttribute("data-octant-id") ?? undefined;
  };

  const readComputedPosition = (layerId: string): StudioComputedPosition | undefined =>
    readComputedLayerPosition(iframeRef.current, layerId);

  const framePoint = (clientX: number, clientY: number): StudioPoint | undefined => {
    const overlay = overlayRef.current;
    if (overlay === null) return undefined;
    const bounds = overlay.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(dims.width, (clientX - bounds.left) / zoom)),
      y: Math.max(0, Math.min(dims.height, (clientY - bounds.top) / zoom)),
    };
  };

  const drawing =
    !panningMode &&
    ((tool === "lasso" && onPick !== undefined) ||
      (tool === "mark" && onMark !== undefined) ||
      (tool === "box" && !readOnly));

  const beginStroke = (event: PointerEvent<HTMLDivElement>): boolean => {
    if (!drawing || event.button !== 0) return false;
    const start = framePoint(event.clientX, event.clientY);
    if (start === undefined) return true;
    event.preventDefault();
    event.stopPropagation();
    if (tool === "mark" && markKind === "note") {
      setNoteDraft({ at: start, value: "" });
      return true;
    }
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const next = {
      kind: tool === "lasso" || tool === "box" ? tool : markKind,
      points: [start],
    };
    strokeRef.current = next;
    setStroke(next);
    return true;
  };

  const extendStroke = (event: PointerEvent<HTMLDivElement>): boolean => {
    const active = strokeRef.current;
    if (active === undefined) return false;
    const point = framePoint(event.clientX, event.clientY);
    if (point === undefined) return true;
    const first = active.points[0] ?? point;
    const next = {
      kind: active.kind,
      points:
        active.kind === "scribble" || active.kind === "circle"
          ? [...active.points, point]
          : [first, point],
    };
    strokeRef.current = next;
    setStroke(next);
    return true;
  };

  const finishStroke = (event: PointerEvent<HTMLDivElement>): boolean => {
    const active = strokeRef.current;
    if (active === undefined) return false;
    strokeRef.current = undefined;
    setStroke(undefined);
    const box = boundsOf(active.points);
    // A press that went nowhere is a click, which adds a box of the usual size.
    if (active.kind === "box" && box.width < 4 && box.height < 4) return true;
    suppressNextClickRef.current = true;
    const doc = iframeRef.current?.contentDocument;
    if (active.kind === "box") {
      onInsertElementAt(frameId, undefined, "box", {
        left: Math.round(box.left),
        top: Math.round(box.top),
        width: Math.max(1, Math.round(box.width)),
        height: Math.max(1, Math.round(box.height)),
      });
      return true;
    }
    if (active.kind === "lasso") {
      if (box.width < 4 && box.height < 4) return true;
      const rect = {
        left: Math.round(box.left),
        top: Math.round(box.top),
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
      onPick?.(
        { kind: "region", frameId, rect, layerIds: studioLayersWithin(doc, rect) },
        event.shiftKey,
      );
      return true;
    }
    if (Math.max(box.width, box.height) < 6) return true;
    const last = active.points[active.points.length - 1] ?? { x: box.left, y: box.top };
    const covered =
      active.kind === "arrow"
        ? [studioLayerAt(doc, last)].filter((id): id is string => id !== undefined)
        : studioLayersWithin(doc, box);
    const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const centerLayer = covered.length === 0 ? studioLayerAt(doc, center) : undefined;
    onMark?.({
      markId: newMarkId(),
      frameId,
      kind: active.kind,
      points: thinStudioStroke(active.points),
      layerIds: centerLayer === undefined ? covered : [centerLayer],
    });
    return true;
  };

  const commitNote = () => {
    const draft = noteDraft;
    setNoteDraft(undefined);
    if (draft === undefined || draft.value.trim() === "") return;
    const doc = iframeRef.current?.contentDocument;
    const layer = studioLayerAt(doc, draft.at);
    onMark?.({
      markId: newMarkId(),
      frameId,
      kind: "note",
      points: thinStudioStroke([draft.at]),
      text: draft.value.trim().slice(0, 280),
      layerIds: layer === undefined ? [] : [layer],
    });
  };

  const handleOverlayPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (beginStroke(event)) return;
    if (
      readOnly ||
      panningMode ||
      tool !== "select" ||
      event.button !== 0 ||
      inlineEdit !== undefined ||
      onMoveLayerPosition === undefined
    ) {
      return;
    }
    const hitId = hitTestLayer(event.clientX, event.clientY);
    if (hitId === undefined) return;
    const rect = measureLayer(hitId);
    if (rect === undefined) return;
    const transform = readLayerTransform(iframeRef.current, hitId);
    if (!transform.moveSupported) return;
    const computedPosition = readComputedPosition(hitId);
    moveState.current = {
      layerId: hitId,
      startX: event.clientX,
      startY: event.clientY,
      initial: rect,
      ...(computedPosition === undefined ? {} : { computedPosition }),
      moved: false,
    };
  };

  const handleOverlayPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (extendStroke(event)) return;
    const active = moveState.current;
    if (active === null) return;
    const rawDx = event.clientX - active.startX;
    const rawDy = event.clientY - active.startY;
    if (!active.moved && Math.hypot(rawDx, rawDy) < 4) return;
    if (!active.moved) {
      active.moved = true;
      onSelect({ frameId, layerId: active.layerId });
      if (typeof event.currentTarget.setPointerCapture === "function") {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }
    setMoveDraft({
      left: active.initial.left + rawDx / zoom,
      top: active.initial.top + rawDy / zoom,
      width: active.initial.width,
      height: active.initial.height,
    });
  };

  const handleOverlayPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (finishStroke(event)) return;
    const active = moveState.current;
    if (active === null) return;
    moveState.current = null;
    setMoveDraft(undefined);
    if (!active.moved) return;
    suppressNextClickRef.current = true;
    const dx = Math.round((event.clientX - active.startX) / zoom);
    const dy = Math.round((event.clientY - active.startY) / zoom);
    if (dx !== 0 || dy !== 0) {
      onMoveLayerPosition?.(frameId, active.layerId, dx, dy, active.computedPosition);
    }
  };

  const handleOverlayMove = (event: MouseEvent<HTMLDivElement>) => {
    if (
      panningMode ||
      strokeRef.current !== undefined ||
      resizeState.current !== null ||
      moveState.current?.moved === true
    ) {
      return;
    }
    const hitId = hitTestLayer(event.clientX, event.clientY);
    onHoverLayer(hitId);
    setHoveredRect(measureLayer(hitId));
  };

  const handleOverlayClick = (event: MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (panningMode) return;
    event.stopPropagation();
    if (tool === "lasso" || tool === "mark") return;
    const hitId = hitTestLayer(event.clientX, event.clientY);
    if (tool === "select" && event.shiftKey && onPick !== undefined) {
      onPick(
        hitId === undefined
          ? { kind: "frame", frameId }
          : { kind: "layer", frameId, layerId: hitId },
        true,
      );
      return;
    }
    if (!readOnly && (tool === "box" || tool === "text")) {
      onInsertElementAt(frameId, hitId, tool);
      return;
    }
    if (tool === "comment") {
      const label = hitId === undefined ? frame.title : `${frame.title} #${hitId}`;
      onCommentAt?.(frameId, hitId, label);
      return;
    }
    onSelect(hitId === undefined ? { frameId } : { frameId, layerId: hitId });
  };

  const handleOverlayDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (readOnly || panningMode || tool !== "select") return;
    const hitId = hitTestLayer(event.clientX, event.clientY);
    if (hitId === undefined) return;
    const doc = iframeRef.current?.contentDocument;
    const element = doc?.querySelector(`[data-octant-id="${CSS.escape(hitId)}"]`) ?? null;
    if (element === null || element.children.length > 0) return;
    const rect = measureLayer(hitId);
    if (rect === undefined) return;
    onSelect({ frameId, layerId: hitId });
    inlineEditSettledRef.current = false;
    const nextInlineEdit = {
      layerId: hitId,
      value: element.textContent ?? "",
      rect,
    };
    inlineEditRef.current = nextInlineEdit;
    setInlineEdit(nextInlineEdit);
  };

  const commitInlineEdit = (current: { readonly layerId: string; readonly value: string }) => {
    if (inlineEditSettledRef.current) return;
    inlineEditSettledRef.current = true;
    inlineEditRef.current = undefined;
    setInlineEdit(undefined);
    if (!readOnly) {
      onCommitInlineText(frameId, current.layerId, current.value);
    }
  };

  const commitInlineEditRef = useRef(commitInlineEdit);
  commitInlineEditRef.current = commitInlineEdit;

  useLayoutEffect(() => {
    if (registerDraftCommitter === undefined) return;
    return registerDraftCommitter(() => {
      const pending = inlineEditRef.current;
      if (pending !== undefined) {
        commitInlineEditRef.current(pending);
      }
    });
  }, [registerDraftCommitter]);

  const beginResize = (handle: ResizeHandle, event: PointerEvent<HTMLButtonElement>) => {
    if (selectedLayerId === undefined || selectedRect === undefined) return;
    const transform = readLayerTransform(iframeRef.current, selectedLayerId);
    if (!transform.resizeSupported) return;
    event.stopPropagation();
    event.preventDefault();
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    // `getBoundingClientRect()` returns border-box dimensions, while CSS `width`/`height`
    // target the content box whenever `box-sizing` is `content-box` (the default).
    let extraWidth = 0;
    let extraHeight = 0;
    const doc = iframeRef.current?.contentDocument;
    const view = iframeRef.current?.contentWindow;
    const el = doc?.querySelector(`[data-octant-id="${CSS.escape(selectedLayerId)}"]`) ?? null;
    if (el !== null && view !== null && view !== undefined) {
      const computed = view.getComputedStyle(el);
      if (computed.boxSizing !== "border-box") {
        const px = (value: string): number => {
          const parsed = Number.parseFloat(value);
          return Number.isFinite(parsed) ? parsed : 0;
        };
        extraWidth =
          px(computed.paddingLeft) +
          px(computed.paddingRight) +
          px(computed.borderLeftWidth) +
          px(computed.borderRightWidth);
        extraHeight =
          px(computed.paddingTop) +
          px(computed.paddingBottom) +
          px(computed.borderTopWidth) +
          px(computed.borderBottomWidth);
      }
    }
    const computedPosition = readComputedPosition(selectedLayerId);
    resizeState.current = {
      handle,
      startX: event.clientX,
      startY: event.clientY,
      initial: selectedRect,
      latest: selectedRect,
      extraWidth,
      extraHeight,
      ...(computedPosition === undefined ? {} : { computedPosition }),
      layerId: selectedLayerId,
    };
    setResizeDraft(selectedRect);
  };

  const moveResize = (event: PointerEvent<HTMLButtonElement>) => {
    const active = resizeState.current;
    if (active === null) return;
    event.stopPropagation();
    const dx = (event.clientX - active.startX) / zoom;
    const dy = (event.clientY - active.startY) / zoom;
    const minWidth = Math.max(16, Math.ceil(active.extraWidth));
    const minHeight = Math.max(16, Math.ceil(active.extraHeight));
    let width = active.initial.width;
    let height = active.initial.height;
    let left = active.initial.left;
    let top = active.initial.top;
    if (active.handle.includes("e")) {
      width = Math.max(minWidth, Math.round(active.initial.width + dx));
    }
    if (active.handle.includes("s")) {
      height = Math.max(minHeight, Math.round(active.initial.height + dy));
    }
    if (active.handle.includes("w")) {
      width = Math.max(minWidth, Math.round(active.initial.width - dx));
      left = active.initial.left + (active.initial.width - width);
    }
    if (active.handle.includes("n")) {
      height = Math.max(minHeight, Math.round(active.initial.height - dy));
      top = active.initial.top + (active.initial.height - height);
    }
    const nextRect = { left, top, width, height };
    active.latest = nextRect;
    setResizeDraft(nextRect);
  };

  const endResize = (event: PointerEvent<HTMLButtonElement>) => {
    const active = resizeState.current;
    if (active === null) return;
    event.stopPropagation();
    const finalRect = active.latest;
    const dx = Math.round(finalRect.left - active.initial.left);
    const dy = Math.round(finalRect.top - active.initial.top);
    const changedX = active.handle.includes("e") || active.handle.includes("w");
    const changedY = active.handle.includes("n") || active.handle.includes("s");
    const cssWidth = changedX
      ? Math.max(0, Math.round(finalRect.width - active.extraWidth))
      : undefined;
    const cssHeight = changedY
      ? Math.max(0, Math.round(finalRect.height - active.extraHeight))
      : undefined;
    resizeState.current = null;
    setResizeDraft(undefined);
    onResizeLayer(frameId, active.layerId, cssWidth, cssHeight, dx, dy, active.computedPosition);
  };

  const cancelResize = (event: PointerEvent<HTMLButtonElement>) => {
    if (resizeState.current === null) return;
    event.stopPropagation();
    resizeState.current = null;
    setResizeDraft(undefined);
  };

  const activeBox = resizeDraft ?? moveDraft ?? selectedRect;
  const distanceGuides =
    altPressed &&
    activeBox !== undefined &&
    hoveredRect !== undefined &&
    hoveredLayerId !== selectedLayerId
      ? computeDistanceGuides(activeBox, hoveredRect)
      : [];
  const caption =
    widthOverride === undefined
      ? frame.title
      : `${frame.title} · ${String(widthOverride)} px and narrower`;

  return (
    <div
      className={[
        "design-studio__artboard-frame",
        selected ? "design-studio__artboard-frame--selected" : "",
        agentEditing ? "design-studio__artboard-frame--agent-editing" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-connect={connectRole}
      data-studio-frame={widthOverride === undefined ? frameId : undefined}
      data-studio-responsive-width={widthOverride}
      data-picked={picks.some((pick) => pick.kind === "frame") ? "true" : undefined}
    >
      <div className="design-studio__frame-bar">
        <OctantButton
          aria-label={widthOverride === undefined ? undefined : caption}
          className="design-studio__frame-label"
          data-testid={
            widthOverride === undefined ? `design-studio-frame-label-${frameId}` : undefined
          }
          onClick={(event) => {
            if (event.shiftKey && onPick !== undefined) {
              onPick({ kind: "frame", frameId }, true);
              return;
            }
            onSelect({ frameId });
          }}
          size="sm"
          type="button"
          variant="bare"
        >
          {widthOverride === undefined ? (
            <>
              <span title={caption}>{caption}</span>
              <span className="design-studio__frame-dims">
                {`${String(dims.width)} × ${String(dims.height)}`}
              </span>
            </>
          ) : (
            // The width is what tells the copies apart, so it is never cut; the
            // rest stands beside it where a copy is drawn wide enough.
            <>
              <span title={caption}>{`${String(widthOverride)} px`}</span>
              <span className="design-studio__frame-dims">and narrower</span>
            </>
          )}
        </OctantButton>
        {entrance === undefined ? null : (
          <span
            className="design-studio__frame-entrance"
            data-testid={`design-studio-entrance-${frameId}`}
          >
            {canvasEntranceCaption(entrance)}
          </span>
        )}
        {onConnectHere === undefined ? null : (
          <OctantButton
            aria-label={`Link to ${frame.title}`}
            className="design-studio__connect-here"
            data-connect-here=""
            onClick={onConnectHere}
            size="sm"
            type="button"
            variant="secondary"
          >
            Link here
          </OctantButton>
        )}
      </div>
      <div
        className="design-studio__frame-surface"
        style={{ width: dims.width, height: dims.height }}
      >
        <iframe
          className="design-studio__iframe"
          onLoad={(event) => {
            const iframe = event.currentTarget;
            refreshOverlays();
            setMeasuredPage(srcDoc);
            void installFrameFonts(iframe, resolvedFonts).then((loaded) => {
              if (loaded && iframeRef.current === iframe) refreshOverlays();
            });
          }}
          ref={iframeRef}
          referrerPolicy="no-referrer"
          sandbox="allow-same-origin"
          srcDoc={srcDoc}
          style={{ width: dims.width, height: dims.height }}
          title={`${frame.title}, Design Studio frame`}
        />
        <div
          className="design-studio__overlay"
          // Set once this page has loaded and its layers' boxes were read, so
          // a check can wait for the outlines drawn from them.
          data-measured={measuredPage === srcDoc ? "true" : undefined}
          data-testid={`design-studio-overlay-${frameId}`}
          onClick={handleOverlayClick}
          onDoubleClick={handleOverlayDoubleClick}
          onMouseLeave={() => {
            onHoverLayer(undefined);
            setHoveredRect(undefined);
          }}
          onMouseMove={handleOverlayMove}
          onPointerCancel={() => {
            moveState.current = null;
            setMoveDraft(undefined);
            strokeRef.current = undefined;
            setStroke(undefined);
          }}
          onPointerDown={handleOverlayPointerDown}
          onPointerMove={handleOverlayPointerMove}
          onPointerUp={handleOverlayPointerUp}
          ref={overlayRef}
        >
          {hoveredRect !== undefined && hoveredLayerId !== selectedLayerId ? (
            <div
              aria-hidden="true"
              className="design-studio__hover-box"
              style={{
                left: hoveredRect.left,
                top: hoveredRect.top,
                width: hoveredRect.width,
                height: hoveredRect.height,
              }}
            />
          ) : null}
          {activeBox !== undefined && selectedLayerId !== undefined ? (
            <div
              className="design-studio__selection-box"
              data-dragging={
                resizeDraft !== undefined || moveDraft !== undefined ? "true" : "false"
              }
              data-testid="design-studio-selection-box"
              style={{
                left: activeBox.left,
                top: activeBox.top,
                width: activeBox.width,
                height: activeBox.height,
              }}
            >
              <span className="design-studio__size-pill">
                {`${String(Math.round(activeBox.width))} × ${String(Math.round(activeBox.height))}`}
              </span>
              {onConnectStart === undefined ||
              moveDraft !== undefined ||
              resizeDraft !== undefined ? null : (
                <OctantButton
                  aria-label={`Link to a frame: ${calledLayer?.(selectedLayerId) ?? selectedLayerId}`}
                  aria-pressed={connectRole === "source"}
                  className="design-studio__connect-handle"
                  data-connect-handle=""
                  data-testid="design-studio-connect-handle"
                  onClick={(event) => {
                    // The frame beneath never reads the handle's click as a new selection.
                    event.stopPropagation();
                    onConnectStart(
                      selectedLayerId,
                      event.currentTarget,
                      undefined,
                      event.detail === 0,
                    );
                  }}
                  onPointerDown={(event) => {
                    // The handle draws a link; it never moves or selects the layer.
                    event.stopPropagation();
                    if (event.button !== 0) return;
                    if (typeof event.currentTarget.setPointerCapture === "function") {
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }
                    onConnectStart(selectedLayerId, event.currentTarget, {
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                  onPointerUp={onConnectRelease}
                  size="icon-sm"
                  type="button"
                  variant="bare"
                >
                  <Link aria-hidden="true" size={12} />
                </OctantButton>
              )}
              {readOnly || !selectedResizable
                ? null
                : RESIZE_HANDLES.map((handle) => (
                    <OctantButton
                      aria-label={`Resize ${handle}`}
                      className={`design-studio__handle design-studio__handle--${handle}`}
                      key={handle}
                      onPointerCancel={cancelResize}
                      onPointerDown={(event) => beginResize(handle, event)}
                      onPointerMove={moveResize}
                      onPointerUp={endResize}
                      size="icon-sm"
                      type="button"
                      variant="bare"
                    />
                  ))}
            </div>
          ) : null}
          {distanceGuides.map((guide, index) => (
            <div
              aria-hidden="true"
              className={`design-studio__guide design-studio__guide--${guide.orientation}`}
              key={`${guide.orientation}-${String(index)}`}
              style={
                guide.orientation === "horizontal"
                  ? { left: guide.x, top: guide.y, width: guide.length }
                  : { left: guide.x, top: guide.y, height: guide.length }
              }
            >
              <span className="design-studio__guide-label">{`${String(guide.distance)}px`}</span>
            </div>
          ))}
          {picks.map((pick) => {
            if (pick.kind === "frame") return null;
            const box = pick.kind === "region" ? pick.rect : pickRects.get(pick.layerId);
            if (box === undefined) return null;
            return (
              <div
                aria-hidden="true"
                className={`design-studio__pick design-studio__pick--${pick.kind}`}
                data-testid={`design-studio-pick-${pick.kind}`}
                key={
                  pick.kind === "region"
                    ? `region:${String(box.left)}:${String(box.top)}:${String(box.width)}`
                    : `layer:${pick.layerId}`
                }
                style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              />
            );
          })}
          {marks.length > 0 || stroke !== undefined ? (
            <svg
              aria-hidden="true"
              className="design-studio__marks"
              data-testid="design-studio-marks"
              height={dims.height}
              viewBox={`0 0 ${String(dims.width)} ${String(dims.height)}`}
              width={dims.width}
            >
              <defs>
                <marker
                  id={`${markerId}-head`}
                  markerHeight="8"
                  markerWidth="8"
                  orient="auto-start-reverse"
                  refX="7"
                  refY="4"
                  viewBox="0 0 8 8"
                >
                  <path className="design-studio__mark-head" d="M0,0 L8,4 L0,8 z" />
                </marker>
              </defs>
              {[
                ...marks,
                ...(stroke === undefined
                  ? []
                  : [{ markId: "draft", frameId, layerIds: [], ...stroke }]),
              ].map((mark) => (
                <StudioMarkShape
                  key={mark.markId}
                  kind={mark.kind}
                  markerId={`${markerId}-head`}
                  points={mark.points}
                />
              ))}
            </svg>
          ) : null}
          {marks
            .filter((mark) => mark.kind === "note")
            .map((mark) => (
              <span
                className="design-studio__mark-note"
                key={mark.markId}
                style={{ left: mark.points[0]?.x ?? 0, top: mark.points[0]?.y ?? 0 }}
              >
                {mark.text}
              </span>
            ))}
          {noteDraft === undefined ? null : (
            <div
              className="design-studio__inline-editor"
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              style={{ left: noteDraft.at.x, top: noteDraft.at.y, minWidth: 180 }}
            >
              <OctantInput
                aria-label="Note for the agent"
                autoFocus
                data-testid="design-studio-note-input"
                maxLength={280}
                onBlur={commitNote}
                onChange={(event) => {
                  const value = event.target.value;
                  setNoteDraft((current) =>
                    current === undefined ? current : { ...current, value },
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitNote();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setNoteDraft(undefined);
                  }
                }}
                placeholder="Note for the agent"
                type="text"
                value={noteDraft.value}
              />
            </div>
          )}
          {inlineEdit !== undefined ? (
            <div
              className="design-studio__inline-editor"
              onClick={(event) => event.stopPropagation()}
              style={{
                left: inlineEdit.rect.left,
                top: inlineEdit.rect.top,
                minWidth: Math.max(140, inlineEdit.rect.width),
              }}
            >
              <OctantInput
                aria-label="Edit element text inline"
                autoFocus
                data-testid="design-studio-inline-text"
                onBlur={() => commitInlineEdit(inlineEdit)}
                onChange={(event) => {
                  const value = event.target.value;
                  const currentInline = inlineEditRef.current;
                  const nextInline =
                    currentInline === undefined ? undefined : { ...currentInline, value };
                  inlineEditRef.current = nextInline;
                  setInlineEdit(nextInline);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitInlineEdit(inlineEdit);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    inlineEditSettledRef.current = true;
                    inlineEditRef.current = undefined;
                    setInlineEdit(undefined);
                  }
                }}
                type="text"
                value={inlineEdit.value}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** One mark as the person drew it: an arrow, a circle round what it means, or a scribble. */
function StudioMarkShape({
  kind,
  points,
  markerId,
}: {
  readonly kind: "lasso" | "box" | StudioMarkKind;
  readonly points: ReadonlyArray<StudioPoint>;
  readonly markerId: string;
}) {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return null;
  switch (kind) {
    case "box":
    case "lasso": {
      const box = boundsOf(points);
      return (
        <rect
          className="design-studio__lasso"
          height={box.height}
          width={box.width}
          x={box.left}
          y={box.top}
        />
      );
    }
    case "arrow":
      return (
        <line
          className="design-studio__mark"
          markerEnd={`url(#${markerId})`}
          x1={first.x}
          x2={last.x}
          y1={first.y}
          y2={last.y}
        />
      );
    case "circle": {
      const box = boundsOf(points);
      return (
        <ellipse
          className="design-studio__mark"
          cx={box.left + box.width / 2}
          cy={box.top + box.height / 2}
          rx={Math.max(4, box.width / 2)}
          ry={Math.max(4, box.height / 2)}
        />
      );
    }
    case "scribble":
      return (
        <polyline
          className="design-studio__mark"
          points={points.map((point) => `${String(point.x)},${String(point.y)}`).join(" ")}
        />
      );
    case "note":
      return <circle className="design-studio__mark-pin" cx={first.x} cy={first.y} r={5} />;
  }
}
