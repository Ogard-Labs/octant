import "../../styles/canvas-flow-board.css";
import {
  CANVAS_MAX_FLOW_EDGES,
  CanvasFlowEdge,
  type CanvasBlock,
  type CanvasFlowBlock,
  type CanvasFlowTransition,
  type CanvasMockupBlock,
} from "@octant/contracts/canvas";
import {
  CANVAS_MOCKUP_DEVICE_NAME,
  canvasFlowEdgeCaption,
  canvasFlowTransitionName,
  canvasMockupCallouts,
  canvasMockupFrames,
  createFlowRuntimeState,
  dismissCanvasFlowOverlay,
  setFlowFormValue,
  settleCanvasFlowAsync,
  stepCanvasFlowPrototype,
  type CanvasMockupFrame,
} from "@octant/domain";
import type { CanvasFlowScreenSourceBlock } from "@octant/domain";
import { layoutCanvasFlow } from "@octant/domain";
import { Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { ChevronLeft, Link, Play, RotateCcw, X } from "../../ui/icons";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { BoardZoomControls, useBoardFitScale } from "./BoardZoomControls";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import type { DesignAssetRuntime } from "./designDocument";
import { DesignFrameView, FullscreenButton, useFullscreen, useSize } from "./DesignBlock";
import type { DiagramBoardLayoutRuntime } from "./DiagramBoard";
import { MockupFrame, type MockupFields, type MockupHotspots } from "./MockupBlock";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { useReducedMotion } from "./reducedMotion";
import { DESIGN_RECORDING_MAX_SECONDS } from "../designRecording";
import { TabRecordButton, TabRecordNote, useTabRecording } from "../TabRecordControls";

/**
 * A flow block as a board: the screens it names, drawn at board scale and
 * connected by their transitions, with the diagram board's zoom, pan, and
 * journaled drag. A mockup screen draws through the same frame drawing the
 * document uses; a design screen is its live page, scaled into the node, as
 * the design board draws it. Every pointer gesture has a keyboard path, and
 * the outline lists the flow as text.
 */

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.2;
const KEYBOARD_NUDGE = 10;
const KEYBOARD_NUDGE_LARGE = 50;
const FIT_MARGIN = 24;

interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

interface Drag {
  readonly kind: "screen" | "pan";
  readonly screenId?: string;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

// Pointer capture keeps a fast drag from escaping the node when the cursor
// outruns it; a DOM without the API (jsdom) simply drags without capture.
function capturePointer(event: PointerEvent<Element>): void {
  const target = event.currentTarget;
  if (typeof target.setPointerCapture === "function") target.setPointerCapture(event.pointerId);
}

function releasePointer(event: PointerEvent<Element>): void {
  const target = event.currentTarget;
  if (typeof target.hasPointerCapture === "function" && target.hasPointerCapture(event.pointerId)) {
    target.releasePointerCapture(event.pointerId);
  }
}

function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

export interface FlowBoardProps {
  readonly block: CanvasFlowBlock;
  /** The document's own blocks, where the flow's screens resolve. */
  readonly blocks: ReadonlyArray<CanvasBlock>;
  /** Lets the board journal a drag; absent on surfaces that cannot. */
  readonly layoutRuntime?: DiagramBoardLayoutRuntime;
  /** Reaches the host for a design screen's images; absent, they draw as placeholders. */
  readonly designAssetRuntime?: DesignAssetRuntime;
}

/** Room under a screen for its label, in board pixels. */
const FLOW_SCREEN_LABEL_ALLOWANCE = 28;
/** Room above an edge's line for its label, in board pixels. */
const FLOW_EDGE_LABEL_ALLOWANCE = 20;
/** An arrow's head, in board pixels, whatever its line's width. */
const FLOW_ARROW_HEAD = 12;
/** How far over its line a caption stands. */
const FLOW_CAPTION_RISE = 8;
/** A screen's link handle, in board pixels, standing just past its right side. */
const FLOW_LINK_HANDLE = 20;
/** Room around the handle for its pressed ring, and the gap it keeps from the screen and the line. */
const FLOW_LINK_HANDLE_RING = 4;
/** The band across a screen's middle that holds its Link here button. */
const FLOW_LINK_TARGET_HEIGHT = 36;
/** How far the pointer travels before a press on the handle becomes a drag. */
const FLOW_LINK_DRAG_THRESHOLD = 4;

const MOTION_CUT = "cut";
const MOTION_OPTIONS: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
  { id: MOTION_CUT, label: "Cut" },
  { id: "fade", label: canvasFlowTransitionName("fade") },
  { id: "push", label: canvasFlowTransitionName("push") },
];

const decodeFlowEdge = Schema.decodeUnknownSync(CanvasFlowEdge);

type FlowLink =
  | {
      readonly kind: "added";
      readonly edgeId: string;
      readonly edges: ReadonlyArray<CanvasFlowEdge>;
    }
  | { readonly kind: "existing"; readonly edgeId: string }
  | { readonly kind: "refused"; readonly message: string };

/**
 * A link from one screen to another as the board writes it: the flow's own
 * plain link between them when it holds one, else a new edge named by the
 * first free `link-<n>`. A hotspot's link is written where the hotspot lives,
 * in its mockup or design frame, so the board adds only screen-level links.
 */
export function linkFlowScreens(block: CanvasFlowBlock, from: string, to: string): FlowLink {
  if (from === to) return { kind: "refused", message: "A screen cannot link to itself." };
  const existing = block.edges.find(
    (edge) =>
      String(edge.fromScreenId) === from &&
      String(edge.toScreenId) === to &&
      edge.fromNodeId === undefined,
  );
  if (existing !== undefined) return { kind: "existing", edgeId: String(existing.edgeId) };
  if (block.edges.length >= CANVAS_MAX_FLOW_EDGES) {
    return {
      kind: "refused",
      message: `This flow already holds ${String(CANVAS_MAX_FLOW_EDGES)} links.`,
    };
  }
  const taken = new Set(block.edges.map((edge) => String(edge.edgeId)));
  let count = 1;
  while (taken.has(`link-${String(count)}`)) count += 1;
  const edgeId = `link-${String(count)}`;
  return {
    kind: "added",
    edgeId,
    edges: [...block.edges, decodeFlowEdge({ edgeId, fromScreenId: from, toScreenId: to })],
  };
}

/** The flow's edges with one link's motion chosen; a cut writes no transition. */
export function retimeFlowEdge(
  block: CanvasFlowBlock,
  edgeId: string,
  motion: string,
): ReadonlyArray<CanvasFlowEdge> {
  return block.edges.map((edge) => {
    if (String(edge.edgeId) !== edgeId) return edge;
    const { transition: _transition, ...rest } = edge;
    return motion === "fade" || motion === "push" ? { ...rest, transition: motion } : rest;
  });
}

/**
 * Whether a key was pressed on the board itself: a select's list or Play's
 * dialog is drawn in a portal, and its Esc closes it, not the board's state.
 */
function ownsKey(event: KeyboardEvent<HTMLElement>): boolean {
  return event.target instanceof Node && event.currentTarget.contains(event.target);
}

/** The screen under a point, its own node or its Link here button. */
function flowScreenAt(clientX: number, clientY: number): string | undefined {
  if (typeof document.elementFromPoint !== "function") return undefined;
  const target = document
    .elementFromPoint(clientX, clientY)
    ?.closest<HTMLElement>("[data-screen-id], [data-link-to]");
  return target?.dataset.screenId ?? target?.dataset.linkTo;
}

export function FlowBoard(props: FlowBoardProps) {
  const [overrides, setOverrides] = useState<ReadonlyMap<string, { x: number; y: number }>>(
    new Map(),
  );
  // A newer version arrived: the layout it carries is the truth, and any
  // unsent nudge from the previous version would land on the wrong sequence.
  useEffect(() => setOverrides(new Map()), [props.block]);
  const sources = useMemo(
    () => flowScreenSources(props.block, props.blocks),
    [props.block, props.blocks],
  );
  const committedLayout = useMemo(
    () => layoutCanvasFlow(props.block, sources),
    [props.block, sources],
  );
  // While a screen is mid-drag the whole picture is laid out again from the
  // moved positions, so edges follow the screen rather than pointing at where
  // it used to be.
  const layout = useMemo(
    () =>
      overrides.size === 0
        ? committedLayout
        : layoutCanvasFlow(
            {
              ...props.block,
              layout: "manual",
              screens: props.block.screens.map((screen) => {
                const moved = overrides.get(String(screen.screenId));
                return moved === undefined
                  ? screen
                  : { ...screen, x: moved.x, y: moved.y, positioned: true };
              }),
            },
            sources,
          ),
    [committedLayout, overrides, props.block, sources],
  );
  const byId = new Map(layout.screens.map((screen) => [screen.screenId, screen]));
  // A flow's callouts are numbered in the order the author wrote, like a
  // mockup's; the marker draws on the screen's node and the note lists under
  // the outline, where a comment on the callout anchors to the screen.
  const callouts = new Map(
    (props.block.annotations ?? []).map((annotation, index) => [
      String(annotation.nodeId),
      index + 1,
    ]),
  );
  const fitViewport = (): Viewport => ({ x: -FIT_MARGIN, y: -FIT_MARGIN, zoom: 1 });
  const [viewport, setViewport] = useState<Viewport>(fitViewport);
  const [message, setMessage] = useState<string>();
  const [playing, setPlaying] = useState<string | undefined>(undefined);
  const playButton = useRef<HTMLButtonElement>(null);
  const markerScope = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const [pending, setPending] = useState(false);
  const dragRef = useRef<Drag | undefined>(undefined);
  const svgRef = useRef<SVGSVGElement>(null);
  const drawn = useDrawnExtent(svgRef, committedLayout);
  const viewWidth = committedLayout.width + FIT_MARGIN * 2;
  const fullHeight = committedLayout.height + FIT_MARGIN * 2;
  // Fit frames what is drawn rather than the layout's boxes: a phone screen's
  // box is a whole phone tall while its mockup is as tall as its content, so
  // the board stood about 200px empty above and below the cards.
  const drawnTop = drawn?.top ?? 0;
  const viewHeight = drawn === undefined ? fullHeight : drawn.bottom - drawn.top + FIT_MARGIN * 2;
  const viewBox = `${viewport.x} ${viewport.y + drawnTop} ${viewWidth / viewport.zoom} ${viewHeight / viewport.zoom}`;
  // The box keeps the scale a 16:9 box drew the whole layout at, and is only
  // as tall as the drawn screens need. Narrower than that box it keeps the
  // screens' height at 100% and narrows to the picture's own width, past
  // which it scrolls sideways.
  const naturalWidth = Math.max(viewWidth, (fullHeight * 16) / 9);
  const boardStyle =
    drawn === undefined
      ? undefined
      : ({
          "--canvas-flow-crop-ratio": `${String(naturalWidth)} / ${String(viewHeight)}`,
          "--canvas-flow-picture-height": `${String(viewHeight)}px`,
          "--canvas-flow-picture-width": `${String(viewWidth)}px`,
        } as CSSProperties);
  const fitScale = useBoardFitScale(svgRef, viewWidth, viewHeight);
  const editable = props.layoutRuntime !== undefined && !pending;
  // Linking writes the flow's edges through the person's document revision,
  // which the host refuses whole (a self link, a missing screen, a stale
  // version) before anything is written; a surface without it reads only.
  const reviseFlowEdges = props.layoutRuntime?.onReviseFlowEdges;
  const canLink = reviseFlowEdges !== undefined;
  const [choosingFrom, setChoosingFrom] = useState<string>();
  const [linkLine, setLinkLine] = useState<{
    readonly from: string;
    readonly to?: { readonly x: number; readonly y: number };
  }>();
  const linkDragRef = useRef<
    | {
        readonly from: string;
        readonly startClientX: number;
        readonly startClientY: number;
        moved: boolean;
      }
    | undefined
  >(undefined);
  const linkDragEndedRef = useRef(false);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string>();
  const handleRefs = useRef(new Map<string, HTMLButtonElement>());
  const edgeRefs = useRef(new Map<string, SVGGElement>());
  const firstLinkTarget = useRef<HTMLButtonElement>(null);
  const linkPanelRef = useRef<HTMLDivElement>(null);
  const focusLinkPanel = useRef(false);
  const linkingFrom = choosingFrom ?? linkLine?.from;
  const linkSource = linkingFrom === undefined ? undefined : byId.get(linkingFrom);
  const selectedRoute =
    selectedEdgeId === undefined
      ? undefined
      : layout.edges.find((edge) => edge.edgeId === selectedEdgeId);
  const selectedEdge =
    selectedEdgeId === undefined
      ? undefined
      : props.block.edges.find((edge) => String(edge.edgeId) === selectedEdgeId);
  const firstLinkTargetId =
    choosingFrom === undefined
      ? undefined
      : layout.screens.find((screen) => screen.screenId !== choosingFrom)?.screenId;

  // Choosing where a link goes starts on the first Link here, so the
  // keyboard reaches every other screen from the handle it pressed.
  useEffect(() => {
    if (choosingFrom !== undefined) firstLinkTarget.current?.focus();
  }, [choosingFrom]);

  // A link just drawn opens its motion: the new edge arrives with the host's
  // next version, and focus moves to it then.
  useEffect(() => {
    if (!focusLinkPanel.current || selectedEdge === undefined) return;
    focusLinkPanel.current = false;
    linkPanelRef.current?.focus();
  }, [selectedEdge]);

  const scale = (): number => {
    const svg = svgRef.current;
    if (svg === null) return 1;
    const rect = svg.getBoundingClientRect();
    return rect.width === 0 ? 1 : viewWidth / viewport.zoom / rect.width;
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

  useEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  const fit = () => setViewport(fitViewport());

  const commit = async (screenId: string, x: number, y: number) => {
    const runtime = props.layoutRuntime;
    if (runtime === undefined) return;
    const original = committedLayout.screens.find((screen) => screen.screenId === screenId);
    if (original !== undefined && original.x === x && original.y === y) return;
    setPending(true);
    setMessage(undefined);
    try {
      const screenIdBranded = props.block.screens.find(
        (screen) => String(screen.screenId) === screenId,
      )?.screenId;
      if (screenIdBranded === undefined) return;
      const result = await runtime.onRevise(props.block.blockId, [
        { nodeId: screenIdBranded, x, y },
      ]);
      if (result.kind === "denied") {
        setOverrides(new Map());
        setMessage(result.message);
      }
    } catch {
      setOverrides(new Map());
      setMessage("The board could not be saved on this computer.");
    } finally {
      setPending(false);
    }
  };

  const reviseEdges = async (edges: ReadonlyArray<CanvasFlowEdge>): Promise<boolean> => {
    if (reviseFlowEdges === undefined) return false;
    setPending(true);
    setMessage(undefined);
    try {
      const result = await reviseFlowEdges(props.block.blockId, edges);
      if (result.kind === "accepted") return true;
      setMessage(result.message);
      return false;
    } catch {
      setMessage("The flow could not be saved on this computer.");
      return false;
    } finally {
      setPending(false);
    }
  };

  const linkScreens = async (from: string, to: string) => {
    setChoosingFrom(undefined);
    setLinkLine(undefined);
    const linked = linkFlowScreens(props.block, from, to);
    if (linked.kind === "refused") {
      setMessage(linked.message);
      return;
    }
    focusLinkPanel.current = true;
    if (linked.kind === "existing") {
      setSelectedEdgeId(linked.edgeId);
      return;
    }
    if (await reviseEdges(linked.edges)) setSelectedEdgeId(linked.edgeId);
    else focusLinkPanel.current = false;
  };

  const chooseMotion = (edgeId: string, motion: string) => {
    const edge = props.block.edges.find((candidate) => String(candidate.edgeId) === edgeId);
    if (edge === undefined || (edge.transition ?? MOTION_CUT) === motion) return;
    void reviseEdges(retimeFlowEdge(props.block, edgeId, motion));
  };

  const removeLink = async (edgeId: string, from: string) => {
    const kept = props.block.edges.filter((edge) => String(edge.edgeId) !== edgeId);
    if (!(await reviseEdges(kept))) return;
    setSelectedEdgeId(undefined);
    handleRefs.current.get(from)?.focus();
  };

  const toggleEdge = (edgeId: string) => {
    setChoosingFrom(undefined);
    setSelectedEdgeId((current) => (current === edgeId ? undefined : edgeId));
  };

  const onEdgeKeyDown = (event: KeyboardEvent<SVGGElement>, edgeId: string) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggleEdge(edgeId);
  };

  // The board's point under the pointer, so the line being drawn ends at it;
  // a DOM that cannot map one (jsdom) draws no line and still links on drop.
  const boardPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (svg === null || typeof svg.getScreenCTM !== "function" || typeof DOMPoint !== "function") {
      return undefined;
    }
    const matrix = svg.getScreenCTM();
    if (matrix === null) return undefined;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };

  const onHandlePointerDown = (event: PointerEvent<HTMLButtonElement>, from: string) => {
    // The handle draws a link; it never moves the screen or pans the board.
    event.stopPropagation();
    linkDragEndedRef.current = false;
    if (!editable || !canLink || event.button !== 0) return;
    capturePointer(event);
    linkDragRef.current = {
      from,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
    };
  };

  const onHandlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = linkDragRef.current;
    if (drag === undefined) return;
    const travelled = Math.hypot(
      event.clientX - drag.startClientX,
      event.clientY - drag.startClientY,
    );
    if (!drag.moved && travelled < FLOW_LINK_DRAG_THRESHOLD) return;
    drag.moved = true;
    const to = boardPoint(event.clientX, event.clientY);
    setChoosingFrom(undefined);
    setSelectedEdgeId(undefined);
    setLinkLine(to === undefined ? { from: drag.from } : { from: drag.from, to });
  };

  const onHandlePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = linkDragRef.current;
    linkDragRef.current = undefined;
    releasePointer(event);
    if (drag === undefined || !drag.moved) return;
    // The click that ends a drag is not a press of the handle.
    linkDragEndedRef.current = true;
    setLinkLine(undefined);
    const to = flowScreenAt(event.clientX, event.clientY);
    if (to === undefined || to === drag.from) return;
    void linkScreens(drag.from, to);
  };

  const onHandlePointerCancel = (event: PointerEvent<HTMLButtonElement>) => {
    linkDragRef.current = undefined;
    releasePointer(event);
    setLinkLine(undefined);
  };

  const onHandleClick = (event: { readonly detail: number }, from: string) => {
    if (event.detail !== 0 && linkDragEndedRef.current) {
      linkDragEndedRef.current = false;
      return;
    }
    if (!editable) return;
    setSelectedEdgeId(undefined);
    setChoosingFrom((current) => (current === from ? undefined : from));
  };

  const onScreenPointerDown = (event: PointerEvent<Element>, screenId: string) => {
    if (!editable || event.button !== 0) return;
    const screen = byId.get(screenId);
    if (screen === undefined) return;
    event.stopPropagation();
    capturePointer(event);
    dragRef.current = {
      kind: "screen",
      screenId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: screen.x,
      startY: screen.y,
      moved: false,
    };
  };

  const onBackgroundPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    capturePointer(event);
    dragRef.current = {
      kind: "pan",
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: viewport.x,
      startY: viewport.y,
      moved: false,
    };
  };

  const onPointerMove = (event: PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    if (drag === undefined) return;
    const factor = scale();
    const dx = (event.clientX - drag.startClientX) * factor;
    const dy = (event.clientY - drag.startClientY) * factor;
    if (Math.abs(dx) + Math.abs(dy) > 0) drag.moved = true;
    if (drag.kind === "pan") {
      setViewport((current) => ({ ...current, x: drag.startX - dx, y: drag.startY - dy }));
      return;
    }
    if (drag.screenId === undefined) return;
    const screenId = drag.screenId;
    setOverrides((current) => {
      const next = new Map(current);
      next.set(screenId, { x: Math.round(drag.startX + dx), y: Math.round(drag.startY + dy) });
      return next;
    });
  };

  const onPointerUp = (event: PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = undefined;
    if (drag === undefined) return;
    releasePointer(event);
    if (drag.kind !== "screen" || drag.screenId === undefined || !drag.moved) return;
    // Compute from the gesture itself: reading `overrides` here races a sync
    // pointerMove→pointerUp, so commit would see the pre-drag position.
    const factor = scale();
    const x = Math.round(drag.startX + (event.clientX - drag.startClientX) * factor);
    const y = Math.round(drag.startY + (event.clientY - drag.startClientY) * factor);
    void commit(drag.screenId, x, y);
  };

  const onScreenKeyDown = (event: KeyboardEvent<Element>, screenId: string) => {
    const screen = byId.get(screenId);
    if (screen === undefined) return;
    const step = event.shiftKey ? KEYBOARD_NUDGE_LARGE : KEYBOARD_NUDGE;
    const delta =
      event.key === "ArrowLeft"
        ? { x: -step, y: 0 }
        : event.key === "ArrowRight"
          ? { x: step, y: 0 }
          : event.key === "ArrowUp"
            ? { x: 0, y: -step }
            : event.key === "ArrowDown"
              ? { x: 0, y: step }
              : undefined;
    if (delta === undefined || !editable) return;
    event.preventDefault();
    const x = screen.x + delta.x;
    const y = screen.y + delta.y;
    setOverrides((current) => new Map(current).set(screenId, { x, y }));
    void commit(screenId, x, y);
  };

  const onBoardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomBy(ZOOM_STEP);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomBy(1 / ZOOM_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      fit();
    } else if (event.key !== "Escape" || !ownsKey(event)) {
      return;
    } else if (choosingFrom !== undefined) {
      // Esc ends a link being drawn and returns to the handle that began it.
      event.preventDefault();
      event.stopPropagation();
      setChoosingFrom(undefined);
      handleRefs.current.get(choosingFrom)?.focus();
    } else if (linkLine !== undefined) {
      // Esc drops a link being dragged; the release that follows links nothing.
      event.preventDefault();
      event.stopPropagation();
      linkDragRef.current = undefined;
      linkDragEndedRef.current = true;
      setLinkLine(undefined);
    } else if (selectedEdgeId !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      setSelectedEdgeId(undefined);
      edgeRefs.current.get(selectedEdgeId)?.focus();
    }
  };

  return (
    <div
      aria-label="Flow board"
      className="canvas-board canvas-flow-board"
      data-editable={editable ? "true" : "false"}
      data-linking={linkSource === undefined ? undefined : "true"}
      onKeyDown={onBoardKeyDown}
      role="group"
    >
      <div className="canvas-board__controls">
        <BoardZoomControls
          onFit={fit}
          onZoomIn={() => zoomBy(ZOOM_STEP)}
          onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
          zoom={viewport.zoom * fitScale}
        >
          <OctantButton
            onClick={() => setPlaying(String(props.block.screens[0]?.screenId ?? ""))}
            ref={playButton}
            title="Play the flow from its first screen"
            type="button"
            variant="ghost"
          >
            <Play aria-hidden="true" size={16} />
            Play
          </OctantButton>
        </BoardZoomControls>
        {linkSource === undefined ? null : (
          <p className="canvas-flow-board__link-hint" role="status">
            {`Link ${linkSource.label} to a screen: drop it on one, or choose Link here. Esc cancels.`}
          </p>
        )}
      </div>
      {/* At its natural scale the board scrolls sideways in a narrow column
          rather than shrinking its screens until their words cannot be read. */}
      <div className="canvas-flow-board__scroll">
        <svg
          className="canvas-board__svg"
          role="presentation"
          onPointerCancel={onPointerUp}
          onPointerDown={onBackgroundPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          ref={svgRef}
          style={boardStyle}
          viewBox={viewBox}
        >
          <defs>
            {/* One head for a link at rest and one in the accent, for the link
                that is chosen or being drawn. Both keep one size, so a chosen
                link's wider line never swells its head into the caption. */}
            {(["neutral", "accent"] as const).map((tone) => (
              <marker
                className="canvas-block__diagram-arrowhead"
                data-tone={tone}
                id={`${markerScope}-arrow-${tone}`}
                key={tone}
                markerHeight={FLOW_ARROW_HEAD}
                markerUnits="userSpaceOnUse"
                markerWidth={FLOW_ARROW_HEAD}
                orient="auto-start-reverse"
                refX={9}
                refY={5}
                viewBox="0 0 10 10"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" />
              </marker>
            ))}
          </defs>
          {layout.edges.map((edge) => {
            // The label sits at the route's middle, offset above the line, so it
            // reads between the screens it joins rather than over either.
            const first = edge.points[0];
            const last = edge.points.at(-1);
            // The head is no part of the line a caption is centred on, and the
            // caption stands higher than the head's half height.
            const head =
              first === undefined || last === undefined
                ? 0
                : Math.sign(last.x - first.x) *
                  Math.min(FLOW_ARROW_HEAD, Math.abs(last.x - first.x));
            const labelX =
              first === undefined || last === undefined
                ? 0
                : first.x + (last.x - head - first.x) / 2;
            const labelY =
              first === undefined || last === undefined
                ? 0
                : first.y + (last.y - first.y) / 2 - FLOW_CAPTION_RISE;
            // A transition with motion names it after the label, so a still
            // board says how Play moves there.
            const caption = canvasFlowEdgeCaption(edge);
            const points = edge.points.map((point) => `${point.x},${point.y}`).join(" ");
            const selected = edge.edgeId === selectedEdgeId;
            // Where the board can link, each link is a control: chosen, it
            // offers the motion Play moves along it with.
            return (
              <g
                aria-label={
                  canLink
                    ? `Link from ${edge.from.label} to ${edge.to.label}${edge.label === undefined ? "" : `: ${edge.label}`}`
                    : undefined
                }
                aria-pressed={canLink ? selected : undefined}
                className={canLink ? "canvas-flow-board__link" : undefined}
                data-edge-id={edge.edgeId}
                data-selected={selected ? "true" : undefined}
                key={edge.edgeId}
                onClick={canLink ? () => toggleEdge(edge.edgeId) : undefined}
                onKeyDown={canLink ? (event) => onEdgeKeyDown(event, edge.edgeId) : undefined}
                onPointerDown={canLink ? (event) => event.stopPropagation() : undefined}
                ref={(node) => {
                  if (node === null) edgeRefs.current.delete(edge.edgeId);
                  else edgeRefs.current.set(edge.edgeId, node);
                }}
                role={canLink ? "button" : undefined}
                tabIndex={canLink ? 0 : undefined}
              >
                {canLink ? (
                  <polyline className="canvas-flow-board__link-hit" points={points} />
                ) : null}
                <polyline
                  className="canvas-block__diagram-edge canvas-flow-board__edge"
                  data-tone={edge.tone}
                  markerEnd={`url(#${markerScope}-arrow-${selected ? "accent" : "neutral"})`}
                  points={points}
                />
                {caption === undefined ? null : (
                  <text
                    className="canvas-block__diagram-edge-label"
                    data-transition={edge.transition}
                    x={labelX}
                    y={labelY}
                  >
                    {caption}
                  </text>
                )}
              </g>
            );
          })}
          {layout.screens.map((screen) => (
            <g
              className="canvas-flow-board__node"
              data-link-candidate={
                linkingFrom !== undefined && linkingFrom !== screen.screenId ? "true" : undefined
              }
              key={screen.screenId}
            >
              <foreignObject
                height={screen.height + FLOW_SCREEN_LABEL_ALLOWANCE}
                width={screen.width}
                x={screen.x}
                y={screen.y}
              >
                <div
                  aria-label={`${screen.label} screen`}
                  className="canvas-flow-board__screen"
                  data-screen-id={screen.screenId}
                  data-source={screen.source}
                  onKeyDown={(event) => onScreenKeyDown(event, screen.screenId)}
                  onPointerDown={(event) => onScreenPointerDown(event, screen.screenId)}
                  role={editable ? "button" : undefined}
                  // The layout's box sets where the edges join: its mid-height. A
                  // design frame fills the box; a mockup frame is as tall as its
                  // content and centred on that mid-height, so the arrow still
                  // meets its side without four fifths of an empty phone below.
                  style={
                    { "--canvas-flow-screen-h": `${String(screen.height)}px` } as CSSProperties
                  }
                  tabIndex={editable ? 0 : undefined}
                >
                  {screen.source === "mockup" ? (
                    <MockupScreen
                      blockId={screen.blockId}
                      blocks={props.blocks}
                      {...(screen.variantId === undefined ? {} : { variantId: screen.variantId })}
                    />
                  ) : (
                    <DesignScreen
                      {...(props.designAssetRuntime === undefined
                        ? {}
                        : { assetRuntime: props.designAssetRuntime })}
                      blockId={screen.blockId}
                      blocks={props.blocks}
                      {...(screen.frameId === undefined ? {} : { frameId: screen.frameId })}
                      height={screen.height}
                      scale={screen.scale}
                      width={screen.width}
                    />
                  )}
                  {screenNamedInFrame(screen, props.blocks) ? null : (
                    <span className="canvas-flow-board__screen-label">{screen.label}</span>
                  )}
                  {callouts.get(screen.screenId) === undefined ? null : (
                    <span aria-hidden="true" className="canvas-flow-board__callout">
                      {String(callouts.get(screen.screenId))}
                    </span>
                  )}
                </div>
              </foreignObject>
              {!canLink ? null : (
                // Past the screen's right side, just under the line its links
                // leave along, never inside its node: the node is the control
                // that moves it. On the line it covered the link's start and
                // caption. Its box holds the pressed ring too, which a box the
                // handle's own size clipped to a stray square.
                <foreignObject
                  height={FLOW_LINK_HANDLE + 2 * FLOW_LINK_HANDLE_RING}
                  width={FLOW_LINK_HANDLE + 2 * FLOW_LINK_HANDLE_RING}
                  // The handle 2px past the side, as the board's margin allows.
                  x={screen.x + screen.width + 2 - FLOW_LINK_HANDLE_RING}
                  y={screen.y + screen.height / 2}
                >
                  <OctantButton
                    aria-label={`Link ${screen.label} to a screen`}
                    aria-pressed={linkingFrom === screen.screenId}
                    className="canvas-flow-board__link-handle"
                    data-link-handle=""
                    disabled={pending}
                    onClick={(event) => onHandleClick(event, screen.screenId)}
                    onPointerCancel={onHandlePointerCancel}
                    onPointerDown={(event) => onHandlePointerDown(event, screen.screenId)}
                    onPointerMove={onHandlePointerMove}
                    onPointerUp={onHandlePointerUp}
                    ref={(node) => {
                      if (node === null) handleRefs.current.delete(screen.screenId);
                      else handleRefs.current.set(screen.screenId, node);
                    }}
                    size="icon-sm"
                    title="Drag to a screen, or press to choose one"
                    type="button"
                    variant="bare"
                  >
                    <Link aria-hidden="true" size={12} />
                  </OctantButton>
                </foreignObject>
              )}
              {choosingFrom === undefined || choosingFrom === screen.screenId ? null : (
                <foreignObject
                  height={FLOW_LINK_TARGET_HEIGHT}
                  width={screen.width}
                  x={screen.x}
                  y={screen.y + screen.height / 2 - FLOW_LINK_TARGET_HEIGHT / 2}
                >
                  <div className="canvas-flow-board__link-target">
                    <OctantButton
                      aria-label={`Link ${linkSource?.label ?? ""} to ${screen.label}`}
                      data-link-to={screen.screenId}
                      disabled={pending}
                      onClick={() => void linkScreens(choosingFrom, screen.screenId)}
                      // A press here never starts a pan, which would take the click.
                      onPointerDown={(event) => event.stopPropagation()}
                      ref={screen.screenId === firstLinkTargetId ? firstLinkTarget : undefined}
                      size="sm"
                      type="button"
                    >
                      Link here
                    </OctantButton>
                  </div>
                </foreignObject>
              )}
            </g>
          ))}
          {linkLine?.to === undefined || linkSource === undefined ? null : (
            <line
              className="canvas-flow-board__link-line"
              markerEnd={`url(#${markerScope}-arrow-accent)`}
              x1={linkSource.x + linkSource.width}
              x2={linkLine.to.x}
              y1={linkSource.y + linkSource.height / 2}
              y2={linkLine.to.y}
            />
          )}
        </svg>
      </div>
      {selectedRoute === undefined || selectedEdge === undefined ? null : (
        <div
          aria-label={`Link from ${selectedRoute.from.label} to ${selectedRoute.to.label}`}
          className="canvas-flow-board__link-panel"
          data-testid="canvas-flow-link-panel"
          ref={linkPanelRef}
          role="group"
          tabIndex={-1}
        >
          <span className="canvas-flow-board__link-name">
            {`${selectedRoute.from.label} → ${selectedRoute.to.label}`}
          </span>
          <label className="canvas-flow-board__link-field">
            <span>Moves in with</span>
            <OctantSelectField
              aria-label={`How Play moves to ${selectedRoute.to.label}`}
              data-testid="canvas-flow-link-motion"
              disabled={pending}
              onValueChange={(motion) => chooseMotion(selectedRoute.edgeId, motion)}
              options={MOTION_OPTIONS}
              value={selectedEdge.transition ?? MOTION_CUT}
            />
          </label>
          <OctantButton
            disabled={pending}
            onClick={() => void removeLink(selectedRoute.edgeId, selectedRoute.from.screenId)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Remove link
          </OctantButton>
        </div>
      )}
      {(props.block.annotations ?? []).length === 0 ? null : (
        <ol className="canvas-flow-board__callouts" aria-label={`Callouts on ${props.block.title}`}>
          {(props.block.annotations ?? []).map((annotation, index) => (
            <li className="canvas-flow-board__callout-note" key={String(annotation.nodeId)}>
              <span aria-hidden="true" className="canvas-flow-board__callout">
                {String(index + 1)}
              </span>
              <span>
                <span className="canvas-flow-board__callout-target">
                  {byId.get(String(annotation.nodeId))?.label ?? String(annotation.nodeId)}
                </span>
                {` — ${annotation.note}`}
              </span>
            </li>
          ))}
        </ol>
      )}
      <OctantCollapsible className="canvas-flow-board__outline" summary="Outline">
        <ul>
          {layout.screens.map((screen) => (
            <li key={screen.screenId}>{screen.label}</li>
          ))}
        </ul>
        <ul>
          {layout.edges.map((edge) => (
            <li key={edge.edgeId}>
              {`${edge.from.label} → ${edge.to.label}${edge.label === undefined ? "" : `: ${edge.label}`}${edge.hotspot === undefined ? "" : ` (via ${edge.hotspot.label})`}${edge.transition === undefined ? "" : `, ${canvasFlowTransitionName(edge.transition)}`}`}
            </li>
          ))}
        </ul>
      </OctantCollapsible>
      {message === undefined ? null : (
        <OctantAlert className="canvas-board__message" tone="warning">
          {message}
        </OctantAlert>
      )}
      <OctantDialogPresence>
        {playing === undefined ? null : (
          <FlowPlayer
            block={props.block}
            blocks={props.blocks}
            {...(props.designAssetRuntime === undefined
              ? {}
              : { designAssetRuntime: props.designAssetRuntime })}
            onClose={() => setPlaying(undefined)}
            restoreFocus={playButton}
            startScreenId={playing}
          />
        )}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * How far the board's drawing reaches up and down, in board units: the drawn
 * frames, labels and callouts of each screen at its committed place, and the
 * edges with their labels. Measured, because a mockup is as tall as its
 * content; undefined until measured (a test DOM never is), or when the
 * drawing fills the layout's boxes anyway.
 */
function useDrawnExtent(
  svgRef: RefObject<SVGSVGElement | null>,
  layout: ReturnType<typeof layoutCanvasFlow>,
): { readonly top: number; readonly bottom: number } | undefined {
  const [extent, setExtent] = useState<{ readonly top: number; readonly bottom: number }>();
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return undefined;
    const measure = () => {
      let top = Number.POSITIVE_INFINITY;
      let bottom = Number.NEGATIVE_INFINITY;
      const nodes = new Map(
        Array.from(svg.querySelectorAll<HTMLElement>("[data-screen-id]")).map((node) => [
          node.dataset.screenId,
          node,
        ]),
      );
      for (const screen of layout.screens) {
        const node = nodes.get(screen.screenId);
        if (node === undefined) continue;
        const box = node.getBoundingClientRect();
        const scale = box.height / node.offsetHeight;
        if (!Number.isFinite(scale) || scale <= 0) return;
        for (const part of Array.from(node.children)) {
          const drawnPart = part.getBoundingClientRect();
          if (drawnPart.height === 0) continue;
          top = Math.min(top, screen.y + (drawnPart.top - box.top) / scale);
          bottom = Math.max(bottom, screen.y + (drawnPart.bottom - box.top) / scale);
        }
      }
      // An edge's label stands above its line.
      for (const edge of layout.edges) {
        for (const point of edge.points) {
          top = Math.min(top, point.y - FLOW_EDGE_LABEL_ALLOWANCE);
          bottom = Math.max(bottom, point.y);
        }
      }
      const next =
        Number.isFinite(top) && Number.isFinite(bottom) && bottom - top < layout.height - 1
          ? {
              top: Math.floor(Math.max(0, top)),
              bottom: Math.ceil(Math.min(layout.height, bottom)),
            }
          : undefined;
      setExtent((current) =>
        current?.top === next?.top && current?.bottom === next?.bottom ? current : next,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    for (const node of Array.from(svg.querySelectorAll(".canvas-flow-board__screen > *"))) {
      observer.observe(node);
    }
    return () => observer.disconnect();
  }, [svgRef, layout]);
  return extent;
}

/** The frame a mockup without variants names; a validated block always holds one. */
const EMPTY_MOCKUP_FRAME: CanvasMockupFrame = { key: "screen", label: undefined, roots: [] };

/** The screen a design frame's own anchor names, when it names one: `#octant-flow:results` → `results`. */
export function flowDesignHotspotTarget(hash: string): string | undefined {
  const match = /^#octant-flow:([A-Za-z0-9][A-Za-z0-9._:-]*)$/.exec(hash);
  return match === null ? undefined : (match[1] ?? undefined);
}

/**
 * A flow's click-through prototype: each screen drawn at its own size and
 * scaled to the stage, its named hotspots real buttons, every screen-level
 * transition an explicit Go to link, Back over the path taken, and no script
 * anywhere. Where the person is, and how they got there, is view state alone.
 */
function FlowPlayer(props: {
  readonly block: CanvasFlowBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly designAssetRuntime?: DesignAssetRuntime;
  readonly onClose: () => void;
  readonly restoreFocus: RefObject<HTMLButtonElement | null>;
  readonly startScreenId: string;
}) {
  const { block, blocks } = props;
  const [runtime, setRuntime] = useState(() => ({
    ...createFlowRuntimeState(block),
    currentScreenId: props.startScreenId,
  }));
  const activeScreenId =
    runtime.pendingAsync?.loadingScreenId ?? runtime.overlayStack.at(-1) ?? runtime.currentScreenId;
  // How the screen reached last moved in: the motion of the transition
  // followed. Back, Restart, a scenario, and a dismissed overlay move at once.
  const [motion, setMotion] = useState<CanvasFlowTransition | undefined>(undefined);
  const reducedMotion = useReducedMotion();
  const follow = useCallback(
    (edgeId: string) => {
      setMotion(block.edges.find((edge) => String(edge.edgeId) === edgeId)?.transition);
      setRuntime((prev) => stepCanvasFlowPrototype({ block, blocks, state: prev, edgeId }));
    },
    [block, blocks],
  );
  const [stageRef, stage] = useSize();
  // Play is recorded through the browser's capture of this tab, cropped to
  // the stage, so the video holds the screens and nothing around them.
  const stageElement = useRef<HTMLDivElement | null>(null);
  const holdStage = useCallback(
    (element: HTMLDivElement | null) => {
      stageElement.current = element;
      stageRef(element);
    },
    [stageRef],
  );
  const recorder = useTabRecording(block.title);
  const recordPlay = () => {
    void recorder
      .capture()
      .then((captured) =>
        captured === undefined
          ? undefined
          : recorder.record(captured, stageElement.current, DESIGN_RECORDING_MAX_SECONDS),
      );
  };
  const fullscreen = useFullscreen<HTMLDivElement>();
  const sources = useMemo(() => flowScreenSources(block, blocks), [block, blocks]);
  const layout = useMemo(() => layoutCanvasFlow(block, sources), [block, sources]);
  const box = layout.screens.find((screen) => screen.screenId === activeScreenId);
  const screen = block.screens.find((candidate) => String(candidate.screenId) === activeScreenId);
  const mockupBlock =
    screen === undefined
      ? undefined
      : blocks.find(
          (candidate): candidate is CanvasMockupBlock =>
            candidate.kind === "mockup" && String(candidate.blockId) === String(screen.blockId),
        );
  const intrinsic =
    box === undefined || box.scale === 0
      ? undefined
      : { width: box.width / box.scale, height: box.height / box.scale };
  const scale =
    intrinsic === undefined || stage === undefined
      ? 1
      : Math.min(1, stage.width / intrinsic.width, stage.height / Math.max(intrinsic.height, 1));

  // Automatically settle declarative async transitions after delayMs.
  useEffect(() => {
    const pending = runtime.pendingAsync;
    if (pending === undefined) return;
    const timer = setTimeout(() => {
      setRuntime((prev) => settleCanvasFlowAsync(prev));
    }, pending.delayMs);
    return () => clearTimeout(timer);
  }, [runtime.pendingAsync]);

  const leaving = block.edges.filter((edge) => String(edge.fromScreenId) === activeScreenId);
  const [designHost, setDesignHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const host = designHost;
    if (mockupBlock !== undefined || host === null) return;
    const declared = new Map(
      block.edges
        .filter(
          (edge) => String(edge.fromScreenId) === activeScreenId && edge.fromNodeId !== undefined,
        )
        .map((edge) => [String(edge.toScreenId), String(edge.edgeId)] as const),
    );
    let attached: Window | null = null;
    const followAnchor = () => {
      const target = flowDesignHotspotTarget(attached?.location.hash ?? "");
      const edgeId = target === undefined ? undefined : declared.get(target);
      if (edgeId === undefined) return;
      follow(edgeId);
    };
    const attach = (frame: HTMLIFrameElement) => {
      attached?.removeEventListener("hashchange", followAnchor);
      attached = frame.contentWindow;
      attached?.addEventListener("hashchange", followAnchor);
    };
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLIFrameElement) attach(event.target);
    };
    const present = host.querySelector("iframe");
    if (present !== null) attach(present);
    host.addEventListener("load", onLoad, true);
    return () => {
      host.removeEventListener("load", onLoad, true);
      attached?.removeEventListener("hashchange", followAnchor);
    };
  }, [activeScreenId, block, designHost, follow, mockupBlock]);

  const triggerEdge = follow;
  const hotspots: MockupHotspots = useMemo(
    () =>
      new Map(
        leaving.flatMap((edge) =>
          edge.fromNodeId === undefined
            ? []
            : ([[String(edge.fromNodeId), () => triggerEdge(String(edge.edgeId))]] as const),
        ),
      ),
    [leaving, triggerEdge],
  );
  const screenLevel = leaving.filter(
    (edge) => edge.fromNodeId === undefined || mockupBlock === undefined,
  );
  const validatedFields =
    mockupBlock === undefined
      ? []
      : mockupBlock.nodes.filter(
          (node) =>
            node.component === "form-field" ||
            node.component === "select" ||
            node.validation !== undefined,
        );
  const validationList = Object.entries(runtime.validationErrors);
  // A field or a select is filled in on the screen itself. Any other node a
  // rule checks, and a field that is also a control, keeps an input below the
  // bar, since the screen draws no box to type in there.
  const typedOnScreen = (field: (typeof validatedFields)[number]) =>
    (field.component === "form-field" || field.component === "select") &&
    !hotspots.has(String(field.nodeId));
  const fieldValue = (field: (typeof validatedFields)[number]) => {
    const value = runtime.formValues[String(field.nodeId)] ?? field.value ?? "";
    return typeof value === "string" ? value : String(value);
  };
  const fields: MockupFields = new Map(
    validatedFields.filter(typedOnScreen).map((field) => {
      const key = String(field.nodeId);
      return [
        key,
        {
          value: fieldValue(field),
          onChange: (value: string) => setRuntime((prev) => setFlowFormValue(prev, key, value)),
        },
      ] as const;
    }),
  );
  const fieldsBelowBar = validatedFields.filter((field) => !typedOnScreen(field));

  return (
    <OctantDialog
      className="canvas-flow-player"
      label={`Playing ${block.title}`}
      onClose={props.onClose}
      open
      restoreFocus={props.restoreFocus}
    >
      <div
        className="canvas-flow-player__body"
        onKeyDown={(event) => {
          if (event.key === "Escape" && runtime.overlayStack.length > 0) {
            event.stopPropagation();
            setMotion(undefined);
            setRuntime((prev) => dismissCanvasFlowOverlay(prev));
          }
        }}
        ref={fullscreen.ref}
      >
        <header className="canvas-flow-player__bar">
          <span className="canvas-flow-player__title">{block.title}</span>
          {/* On its own line under the title and the controls, so they never squeeze it. */}
          {(block.scenarios ?? []).length > 0 ? (
            <div className="canvas-flow-player__under">
              <OctantSelectField
                aria-label="Prototype scenario"
                onValueChange={(chosen) => {
                  setMotion(undefined);
                  setRuntime(createFlowRuntimeState(block, chosen === "" ? undefined : chosen));
                }}
                options={[
                  { id: "", label: "Default scenario" },
                  ...(block.scenarios ?? []).map((scenario) => ({
                    id: String(scenario.scenarioId),
                    label: scenario.name,
                  })),
                ]}
                value={runtime.scenarioId ?? ""}
              />
            </div>
          ) : (
            <span className="canvas-flow-player__under canvas-flow-player__hint">
              Tap a control to move between screens
            </span>
          )}
          <div className="canvas-flow-player__actions">
            {runtime.overlayStack.length > 0 ? (
              <OctantButton
                onClick={() => {
                  setMotion(undefined);
                  setRuntime((prev) => dismissCanvasFlowOverlay(prev));
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Dismiss overlay
              </OctantButton>
            ) : null}
            <OctantButton
              aria-label="Go back"
              disabled={runtime.history.length <= 1}
              onClick={() => {
                setMotion(undefined);
                setRuntime((prev) => {
                  if (prev.history.length <= 1) return prev;
                  const nextHistory = prev.history.slice(0, -1);
                  const target = nextHistory.at(-1) ?? prev.currentScreenId;
                  return {
                    ...prev,
                    currentScreenId: target,
                    overlayStack: [],
                    history: nextHistory,
                    validationErrors: {},
                  };
                });
              }}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </OctantButton>
            <OctantButton
              onClick={() => {
                setMotion(undefined);
                setRuntime({
                  ...createFlowRuntimeState(block, runtime.scenarioId),
                  ...(runtime.scenarioId === undefined
                    ? { currentScreenId: props.startScreenId }
                    : {}),
                });
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              <RotateCcw aria-hidden="true" size={16} />
              Restart
            </OctantButton>
            <TabRecordButton onRecord={recordPlay} recorder={recorder} />
            <FullscreenButton fullscreen={fullscreen} />
            <OctantButton
              aria-label="Close"
              onClick={props.onClose}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" size={16} />
            </OctantButton>
          </div>
        </header>
        <TabRecordNote className="canvas-record__note" recorder={recorder} />
        {runtime.statusMessage === undefined ? null : (
          <div
            className="canvas-flow-player__status"
            data-testid="canvas-flow-status"
            role="status"
          >
            <span>{runtime.statusMessage}</span>
            {runtime.pendingAsync !== undefined ? (
              <OctantButton
                onClick={() => setRuntime((prev) => settleCanvasFlowAsync(prev))}
                size="sm"
                type="button"
                variant="ghost"
              >
                Complete now
              </OctantButton>
            ) : null}
          </div>
        )}
        {validationList.length > 0 ? (
          <OctantAlert
            className="canvas-flow-player__errors"
            role="alert"
            testId="canvas-flow-validation-errors"
            tone="danger"
          >
            {validationList.map(([nodeId, msg]) => (
              <p key={nodeId}>{msg}</p>
            ))}
          </OctantAlert>
        ) : null}
        {fieldsBelowBar.length > 0 ? (
          <div className="canvas-flow-player__inputs" data-testid="canvas-flow-form-inputs">
            {fieldsBelowBar.map((field) => {
              const key = String(field.nodeId);
              return (
                <label key={key}>
                  {field.label}
                  <OctantInput
                    aria-label={field.label}
                    onChange={(event) =>
                      setRuntime((prev) => setFlowFormValue(prev, key, event.target.value))
                    }
                    value={fieldValue(field)}
                  />
                </label>
              );
            })}
          </div>
        ) : null}
        <div
          className="canvas-flow-player__stage"
          data-overlay-depth={String(runtime.overlayStack.length)}
          ref={holdStage}
        >
          {box === undefined || screen === undefined ? null : (
            <div
              className="canvas-flow-player__screen"
              data-transition={reducedMotion ? undefined : motion}
              // Each screen is its own element, so the one reached moves in.
              key={activeScreenId}
              style={{
                width: (intrinsic?.width ?? 0) * scale,
                height: (intrinsic?.height ?? 0) * scale,
              }}
            >
              {mockupBlock === undefined ? (
                screen.frameId === undefined ? null : (
                  <div ref={setDesignHost}>
                    <DesignFrameView
                      {...(props.designAssetRuntime === undefined
                        ? {}
                        : { assetRuntime: props.designAssetRuntime })}
                      block={
                        blocks.find(
                          (candidate) =>
                            candidate.kind === "design" &&
                            String(candidate.blockId) === String(screen.blockId),
                        ) as never
                      }
                      frameId={screen.frameId}
                      sandboxOverride="allow-same-origin"
                      scale={scale}
                    />
                  </div>
                )
              ) : (
                <div
                  className="canvas-flow-player__mockup"
                  style={{ width: (intrinsic?.width ?? 0) * scale }}
                >
                  <MockupFrame
                    block={mockupBlock}
                    callouts={canvasMockupCallouts(mockupBlock)}
                    deviceDetail={
                      mockupBlock.size === undefined
                        ? CANVAS_MOCKUP_DEVICE_NAME[mockupBlock.device]
                        : `${String(mockupBlock.size.width)} × ${String(mockupBlock.size.height)}`
                    }
                    frame={
                      canvasMockupFrames(mockupBlock).find(
                        (candidate) =>
                          candidate.key ===
                          (screen?.variantId === undefined ? "screen" : String(screen.variantId)),
                      ) ?? EMPTY_MOCKUP_FRAME
                    }
                    fields={fields}
                    hotspots={hotspots}
                  />
                </div>
              )}
            </div>
          )}
          {screenLevel.length === 0 ? null : (
            <nav aria-label="Continue" className="canvas-flow-player__links">
              {screenLevel.map((edge) => (
                <OctantButton
                  key={String(edge.edgeId)}
                  onClick={() => triggerEdge(String(edge.edgeId))}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {`${edge.label ?? "Continue"} →`}
                </OctantButton>
              ))}
            </nav>
          )}
        </div>
      </div>
    </OctantDialog>
  );
}

/** The document's mockup and design blocks as the flow layout reads them. */
function flowScreenSources(
  flow: CanvasFlowBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasFlowScreenSourceBlock> {
  const wanted = new Set(flow.screens.map((screen) => String(screen.blockId)));
  return blocks.filter((block) =>
    wanted.has(String(block.blockId)),
  ) as ReadonlyArray<CanvasFlowScreenSourceBlock>;
}

/** A mockup screen: the variant the flow names, drawn through the same frame the document draws. */
/**
 * Whether a screen's frame already shows its name: a mockup's bar carries the
 * mockup's title, and a caption under it with the same words named the
 * screen twice.
 */
function screenNamedInFrame(
  screen: { readonly source: string; readonly blockId: string; readonly label: string },
  blocks: ReadonlyArray<CanvasBlock>,
): boolean {
  if (screen.source !== "mockup") return false;
  const block = blocks.find(
    (candidate): candidate is CanvasMockupBlock =>
      candidate.kind === "mockup" && String(candidate.blockId) === screen.blockId,
  );
  return (
    block !== undefined &&
    block.title.trim().toLocaleLowerCase() === screen.label.trim().toLocaleLowerCase()
  );
}

function MockupScreen({
  blockId,
  blocks,
  variantId,
}: {
  readonly blockId: string;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly variantId?: string | undefined;
}) {
  const block = blocks.find(
    (candidate): candidate is CanvasMockupBlock =>
      candidate.kind === "mockup" && String(candidate.blockId) === blockId,
  );
  if (block === undefined) return null;
  const callouts = canvasMockupCallouts(block);
  const frames = canvasMockupFrames(block);
  const frame =
    variantId === undefined
      ? frames[0]
      : frames.find((candidate) => candidate.key === String(variantId));
  if (frame === undefined) return null;
  const deviceDetail =
    block.size === undefined
      ? CANVAS_MOCKUP_DEVICE_NAME[block.device]
      : `${String(block.size.width)} × ${String(block.size.height)}`;
  return (
    <MockupFrame block={block} callouts={callouts} deviceDetail={deviceDetail} frame={frame} />
  );
}

/** A design screen: the named frame of a static design, scaled into the node. */
function DesignScreen({
  assetRuntime,
  blockId,
  blocks,
  frameId,
  height,
  scale,
  width,
}: {
  readonly assetRuntime?: DesignAssetRuntime;
  readonly blockId: string;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly frameId?: string | undefined;
  readonly height: number;
  readonly scale: number;
  readonly width: number;
}) {
  const block = blocks.find(
    (candidate) => candidate.kind === "design" && String(candidate.blockId) === blockId,
  );
  if (block === undefined || block.kind !== "design" || frameId === undefined) return null;
  return (
    // The wrapper takes the frame's own viewport ratio, so a phone or tablet
    // page is not cropped to a landscape box around its scaled iframe.
    <div
      className="canvas-flow-board__design-frame"
      data-canvas-design={blockId}
      style={{ aspectRatio: `${String(width)} / ${String(height)}` }}
    >
      <DesignFrameView
        {...(assetRuntime === undefined ? {} : { assetRuntime })}
        block={block}
        frameId={frameId}
        scale={scale}
      />
    </div>
  );
}
