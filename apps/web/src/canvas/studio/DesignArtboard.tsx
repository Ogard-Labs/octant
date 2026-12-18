import {
  useCallback,
  useEffect,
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
} from "@octant/contracts/canvas";
import { ensureDesignLayerIds } from "@octant/domain";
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
  ) => void;
  readonly onCommentAt?: (frameId: string, layerId: string | undefined, label: string) => void;
  readonly registerDraftCommitter?: (commit: () => void) => () => void;
}

type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_HANDLES: ReadonlyArray<ResizeHandle> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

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
}: DesignArtboardProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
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

  return (
    <div
      className="design-studio__viewport"
      data-pan-active={isPanningDrag ? "true" : "false"}
      data-panning={panningMode ? "true" : "false"}
      data-testid="design-studio-artboard"
      data-tool={tool}
      onPointerCancel={handleViewportPointerUp}
      onPointerDown={handleViewportPointerDown}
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
        {block.frames.map((frame) => {
          const isSelectedFrame = selection.frameId === String(frame.frameId);
          const frameSelectedLayerId = isSelectedFrame ? selection.layerId : undefined;
          const frameHoveredLayerId = isSelectedFrame ? hoveredLayerId : undefined;
          return (
            <StudioFrameCanvas
              agentEditing={agentEditing}
              altPressed={altPressed}
              assetUrls={assetUrls}
              block={block}
              frame={frame}
              key={String(frame.frameId)}
              panningMode={panningMode}
              readOnly={readOnly}
              selected={isSelectedFrame}
              tool={tool}
              zoom={zoom}
              onCommitInlineText={onCommitInlineText}
              onHoverLayer={onHoverLayer}
              onInsertElementAt={onInsertElementAt}
              onResizeLayer={onResizeLayer}
              onSelect={onSelect}
              {...(onMoveLayerPosition === undefined ? {} : { onMoveLayerPosition })}
              {...(frameHoveredLayerId === undefined
                ? {}
                : { hoveredLayerId: frameHoveredLayerId })}
              {...(frameSelectedLayerId === undefined
                ? {}
                : { selectedLayerId: frameSelectedLayerId })}
              {...(onCommentAt === undefined ? {} : { onCommentAt })}
              {...(registerDraftCommitter === undefined ? {} : { registerDraftCommitter })}
              {...(resolvedFonts === undefined ? {} : { resolvedFonts })}
              {...(theme === undefined ? {} : { theme })}
            />
          );
        })}
      </div>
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
  ) => void;
  readonly onCommentAt?: (frameId: string, layerId: string | undefined, label: string) => void;
  readonly registerDraftCommitter?: (commit: () => void) => () => void;
}) {
  const frameId = String(frame.frameId);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dims = designFrameDimensions(block, frame);
  const [selectedRect, setSelectedRect] = useState<StudioElementRect | undefined>(undefined);
  const [selectedResizable, setSelectedResizable] = useState(true);
  const [hoveredRect, setHoveredRect] = useState<StudioElementRect | undefined>(undefined);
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
      frames: [{ ...frame, html: ensured.html }],
    };
  }, [block, frame]);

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
  }, [hoveredLayerId, measureLayer, selectedLayerId]);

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

  const handleOverlayPointerDown = (event: PointerEvent<HTMLDivElement>) => {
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
    if (panningMode || resizeState.current !== null || moveState.current?.moved === true) return;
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
    const hitId = hitTestLayer(event.clientX, event.clientY);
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

  return (
    <div
      className={[
        "design-studio__artboard-frame",
        selected ? "design-studio__artboard-frame--selected" : "",
        agentEditing ? "design-studio__artboard-frame--agent-editing" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-studio-frame={frameId}
    >
      <div className="design-studio__frame-bar">
        <OctantButton
          className="design-studio__frame-label"
          onClick={() => onSelect({ frameId })}
          size="sm"
          type="button"
          variant="bare"
        >
          <span>{frame.title}</span>
          <span className="design-studio__frame-dims">
            {`${String(dims.width)} × ${String(dims.height)}`}
          </span>
        </OctantButton>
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
