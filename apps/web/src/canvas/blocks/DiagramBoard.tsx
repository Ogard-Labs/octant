import type { CanvasDiagramBlock, CanvasFlowBlock, CanvasFlowEdge } from "@octant/contracts/canvas";
import type { CanvasDiagramNodePosition } from "@octant/contracts/canvas-board";
import {
  CANVAS_DIAGRAM_ICON_PATHS,
  canvasDiagramNodeContent,
  layoutCanvasDiagram,
  type CanvasDiagramNodeBox,
} from "@octant/domain";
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
import { BoardZoomControls, useBoardFitScale } from "./BoardZoomControls";
import { CopyPictureButton } from "./CanvasCopyButtons";
import { useCanvasStill } from "./canvasStill";
import { OctantAlert } from "../../ui/base/OctantAlert";

/**
 * How the board hands a finished drag to the host. Absent when the surface
 * cannot journal a layout (a shared snapshot, an older host, a paired
 * browser): the board still zooms and pans, and the nodes stay where the
 * version put them.
 */
export interface DiagramBoardLayoutRuntime {
  readonly onRevise: (
    blockId: CanvasDiagramBlock["blockId"],
    positions: ReadonlyArray<CanvasDiagramNodePosition>,
  ) => Promise<
    { readonly kind: "accepted" } | { readonly kind: "denied"; readonly message: string }
  >;
  /**
   * Writes a flow's links as the person drew them on its board, as their own
   * document edit; the host refuses links the flow cannot hold before it
   * writes anything. Absent where the board cannot change the flow.
   */
  readonly onReviseFlowEdges?: (
    blockId: CanvasFlowBlock["blockId"],
    edges: ReadonlyArray<CanvasFlowEdge>,
  ) => Promise<
    { readonly kind: "accepted" } | { readonly kind: "denied"; readonly message: string }
  >;
}

export interface DiagramBoardProps {
  readonly block: CanvasDiagramBlock;
  readonly layoutRuntime?: DiagramBoardLayoutRuntime;
}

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
  readonly kind: "node" | "pan";
  readonly nodeId?: string;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

// Pointer capture keeps a fast drag from escaping the node when the cursor
// outruns it; a DOM without the API (jsdom) simply drags without capture.
function capturePointer(event: PointerEvent<SVGElement>): void {
  const target = event.currentTarget;
  if (typeof target.setPointerCapture === "function") target.setPointerCapture(event.pointerId);
}

function releasePointer(event: PointerEvent<SVGElement>): void {
  const target = event.currentTarget;
  if (typeof target.hasPointerCapture === "function" && target.hasPointerCapture(event.pointerId)) {
    target.releasePointerCapture(event.pointerId);
  }
}

function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

/**
 * A diagram block as a board: zoom, pan, and fit through the viewBox; a drag
 * or arrow-key nudge moves a node and, when the host offers a layout runtime,
 * appends an immutable version with the new positions. Every pointer gesture
 * has a keyboard path: nodes are focusable, arrows move the focused node,
 * `+` `-` zoom, `0` fits.
 */
export function DiagramBoard(props: DiagramBoardProps) {
  // A still board (a slide) is drawn fitted, with no zoom controls, and
  // neither the wheel nor a drag moves it.
  const still = useCanvasStill();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, { x: number; y: number }>>(
    new Map(),
  );
  // A newer version arrived: the layout it carries is the truth, and any
  // unsent nudge from the previous version would land on the wrong sequence.
  useEffect(() => setOverrides(new Map()), [props.block]);
  const committedLayout = useMemo(() => layoutCanvasDiagram(props.block), [props.block]);
  // While a node is mid-drag the whole picture is laid out again from the
  // moved positions, so edges and group boxes follow the node rather than
  // pointing at where it used to be.
  const layout = useMemo(
    () =>
      overrides.size === 0
        ? committedLayout
        : layoutCanvasDiagram({
            ...props.block,
            layout: "manual",
            nodes: props.block.nodes.map((node) => {
              const moved = overrides.get(String(node.nodeId));
              return moved === undefined
                ? node
                : { ...node, x: moved.x, y: moved.y, positioned: true };
            }),
          }),
    [committedLayout, overrides, props.block],
  );
  const nodes = layout.nodes;
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const fitViewport = (): Viewport => ({
    x: -FIT_MARGIN,
    y: -FIT_MARGIN,
    zoom: 1,
  });
  const [viewport, setViewport] = useState<Viewport>(fitViewport);
  const [message, setMessage] = useState<string>();
  // One arrowhead per tone the edges use, so a toned arrow's head matches its
  // line; ids are scoped to this board because several boards share a page.
  const markerScope = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const arrowTones = [
    ...new Set(
      layout.edges.filter((edge) => edge.style !== "line").map((edge) => edge.tone ?? "neutral"),
    ),
  ];
  const [pending, setPending] = useState(false);
  const dragRef = useRef<Drag | undefined>(undefined);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewWidth = committedLayout.width + FIT_MARGIN * 2;
  const viewHeight = committedLayout.height + FIT_MARGIN * 2;
  const viewBox = `${viewport.x} ${viewport.y} ${viewWidth / viewport.zoom} ${viewHeight / viewport.zoom}`;
  const fitScale = useBoardFitScale(svgRef, viewWidth, viewHeight);
  const diagramStyle: CSSProperties & {
    readonly "--octant-diagram-aspect-ratio": string;
    readonly "--canvas-diagram-picture-height": string;
  } = {
    "--octant-diagram-aspect-ratio": `${viewWidth} / ${viewHeight}`,
    "--canvas-diagram-picture-height": `${String(viewHeight)}px`,
  };
  const editable = props.layoutRuntime !== undefined && !pending;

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
        // Zoom about the centre of what is on screen, so the picture grows in
        // place instead of running off toward the origin.
        const centreX = current.x + viewWidth / current.zoom / 2;
        const centreY = current.y + viewHeight / current.zoom / 2;
        return { zoom, x: centreX - viewWidth / zoom / 2, y: centreY - viewHeight / zoom / 2 };
      }),
    [viewWidth, viewHeight],
  );
  // React attaches wheel listeners as passive, so an onWheel prop cannot
  // consume the event. In Electron an unconsumed ctrl+wheel (also what a
  // trackpad pinch sends) scrolls the thread while the board zooms; a plain
  // wheel stays unconsumed so the thread keeps scrolling past the board.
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
  const fit = () => setViewport(fitViewport());

  const commit = async (nodeId: string, x: number, y: number) => {
    const runtime = props.layoutRuntime;
    if (runtime === undefined) return;
    const original = committedLayout.nodes.find((node) => node.nodeId === nodeId);
    if (original !== undefined && original.x === x && original.y === y) return;
    setPending(true);
    setMessage(undefined);
    try {
      const nodeIdBranded = props.block.nodes.find(
        (node) => String(node.nodeId) === nodeId,
      )?.nodeId;
      if (nodeIdBranded === undefined) return;
      const result = await runtime.onRevise(props.block.blockId, [{ nodeId: nodeIdBranded, x, y }]);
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

  const onNodePointerDown = (event: PointerEvent<SVGGElement>, nodeId: string) => {
    if (!editable || event.button !== 0) return;
    const node = byId.get(nodeId);
    if (node === undefined) return;
    event.stopPropagation();
    capturePointer(event);
    dragRef.current = {
      kind: "node",
      nodeId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: node.x,
      startY: node.y,
      moved: false,
    };
  };

  const onBackgroundPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (still || event.button !== 0) return;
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

  const dragFrameRef = useRef<number | undefined>(undefined);
  const pendingDragRef = useRef<
    | { readonly kind: "pan"; readonly x: number; readonly y: number }
    | { readonly kind: "node"; readonly nodeId: string; readonly x: number; readonly y: number }
    | undefined
  >(undefined);

  const flushPendingDrag = useCallback(() => {
    if (dragFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = undefined;
    }
    const pending = pendingDragRef.current;
    pendingDragRef.current = undefined;
    if (pending === undefined) return;
    if (pending.kind === "pan") {
      setViewport((current) => ({ ...current, x: pending.x, y: pending.y }));
      return;
    }
    setOverrides((current) => {
      const next = new Map(current);
      next.set(pending.nodeId, { x: pending.x, y: pending.y });
      return next;
    });
  }, []);

  useEffect(
    () => () => {
      if (dragFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(dragFrameRef.current);
      }
      dragFrameRef.current = undefined;
      pendingDragRef.current = undefined;
    },
    [],
  );

  const onPointerMove = (event: PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    if (drag === undefined) return;
    const factor = scale();
    const dx = (event.clientX - drag.startClientX) * factor;
    const dy = (event.clientY - drag.startClientY) * factor;
    if (Math.abs(dx) + Math.abs(dy) > 0) drag.moved = true;
    if (drag.kind === "pan") {
      pendingDragRef.current = { kind: "pan", x: drag.startX - dx, y: drag.startY - dy };
    } else if (drag.nodeId !== undefined) {
      pendingDragRef.current = {
        kind: "node",
        nodeId: drag.nodeId,
        x: Math.round(drag.startX + dx),
        y: Math.round(drag.startY + dy),
      };
    } else {
      return;
    }
    if (typeof requestAnimationFrame !== "function") {
      flushPendingDrag();
      return;
    }
    if (dragFrameRef.current !== undefined) return;
    dragFrameRef.current = requestAnimationFrame(() => {
      dragFrameRef.current = undefined;
      flushPendingDrag();
    });
  };

  const onPointerUp = (event: PointerEvent<SVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = undefined;
    flushPendingDrag();
    if (drag === undefined) return;
    releasePointer(event);
    if (drag.kind !== "node" || drag.nodeId === undefined || !drag.moved) return;
    // Compute from the gesture itself. Reading `overrides` here races a sync
    // pointerMove→pointerUp (common in tests and fast releases): setState may
    // not have committed yet, so commit would see the pre-drag position and
    // no-op.
    const factor = scale();
    const x = Math.round(drag.startX + (event.clientX - drag.startClientX) * factor);
    const y = Math.round(drag.startY + (event.clientY - drag.startClientY) * factor);
    void commit(drag.nodeId, x, y);
  };

  const onNodeKeyDown = (event: KeyboardEvent<SVGGElement>, nodeId: string) => {
    const node = byId.get(nodeId);
    if (node === undefined) return;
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
    const x = node.x + delta.x;
    const y = node.y + delta.y;
    setOverrides((current) => new Map(current).set(nodeId, { x, y }));
    void commit(nodeId, x, y);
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
    }
  };

  return (
    <div
      aria-label="Board"
      className="canvas-board"
      data-editable={editable ? "true" : "false"}
      onKeyDown={onBoardKeyDown}
      role="group"
    >
      {still ? null : (
        <div className="canvas-board__controls">
          <BoardZoomControls
            onFit={fit}
            onZoomIn={() => zoomBy(ZOOM_STEP)}
            onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
            zoom={viewport.zoom * fitScale}
          />
          <CopyPictureButton
            picture={() => svgRef.current}
            viewBox={`${-FIT_MARGIN} ${-FIT_MARGIN} ${viewWidth} ${viewHeight}`}
          />
        </div>
      )}
      <svg
        className="canvas-block__diagram-svg canvas-board__svg"
        role="presentation"
        onPointerCancel={onPointerUp}
        onPointerDown={onBackgroundPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={svgRef}
        viewBox={viewBox}
        style={diagramStyle}
      >
        {arrowTones.length === 0 ? null : (
          <defs>
            {arrowTones.map((tone) => (
              <marker
                className="canvas-block__diagram-arrowhead"
                data-tone={tone}
                id={`${markerScope}-arrow-${tone}`}
                key={tone}
                markerHeight={8}
                markerWidth={8}
                orient="auto-start-reverse"
                refX={9}
                refY={5}
                viewBox="0 0 10 10"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" />
              </marker>
            ))}
          </defs>
        )}
        {layout.groups.map((group) => (
          <g
            key={group.groupId}
            className="canvas-block__diagram-group"
            data-depth={group.depth}
            data-group-id={group.groupId}
            data-tone={group.tone}
          >
            <rect x={group.x} y={group.y} width={group.width} height={group.height} rx={8} />
          </g>
        ))}
        {layout.edges.map((edge) => (
          <g data-edge-id={edge.edgeId} key={edge.edgeId}>
            <polyline
              className="canvas-block__diagram-edge"
              data-style={edge.style}
              data-tone={edge.tone}
              markerEnd={
                edge.style === "line"
                  ? undefined
                  : `url(#${markerScope}-arrow-${edge.tone ?? "neutral"})`
              }
              points={edge.points.map((point) => `${point.x},${point.y}`).join(" ")}
            />
            {edge.label === undefined ? null : (
              <text x={edge.labelX} y={edge.labelY} className="canvas-block__diagram-edge-label">
                {edge.label}
              </text>
            )}
          </g>
        ))}
        {/* A group's name stands over the edges that cross its frame. */}
        {layout.groups.map((group) => (
          <g key={group.groupId} className="canvas-block__diagram-group" data-tone={group.tone}>
            <text x={group.x + 10} y={group.y + 15}>
              {group.label}
            </text>
          </g>
        ))}
        {nodes.map((node) => (
          <g
            aria-label={node.label}
            className="canvas-block__diagram-node canvas-board__node"
            data-node-id={node.nodeId}
            key={node.nodeId}
            onKeyDown={(event) => onNodeKeyDown(event, node.nodeId)}
            onPointerDown={(event) => onNodePointerDown(event, node.nodeId)}
            role={editable ? "button" : undefined}
            tabIndex={editable ? 0 : undefined}
          >
            <DiagramNodeShape node={node} />
            <DiagramNodeContent node={node} />
          </g>
        ))}
      </svg>
      {message === undefined ? null : (
        <OctantAlert className="canvas-board__message" tone="warning">
          {message}
        </OctantAlert>
      )}
    </div>
  );
}

/**
 * A node's label, with the icon beside it and the subtitle beneath it when it
 * has them. Where each sits is the domain's, so the board and an export agree.
 * The full subtitle is the node's description, as the drawn one may be cut.
 */
export function DiagramNodeContent({ node }: { readonly node: CanvasDiagramNodeBox }) {
  const content = canvasDiagramNodeContent(node);
  return (
    <>
      {node.detail === undefined ? null : <title>{`${node.label}: ${node.detail}`}</title>}
      {content.icon === undefined ? null : (
        <g
          className="canvas-block__diagram-icon"
          data-icon={content.icon.name}
          transform={`translate(${content.icon.x} ${content.icon.y}) scale(${content.icon.size / 24})`}
        >
          {CANVAS_DIAGRAM_ICON_PATHS[content.icon.name].map((d) => (
            <path d={d} key={d} />
          ))}
        </g>
      )}
      <text x={content.labelX} y={content.labelY}>
        {node.label}
      </text>
      {content.detail === undefined ? null : (
        <text
          className="canvas-block__diagram-node-detail"
          x={content.detail.x}
          y={content.detail.y}
        >
          {content.detail.text}
        </text>
      )}
    </>
  );
}

/**
 * A node drawn as its role's shape: a process a square-cornered box, a
 * decision a diamond, a terminator a pill, and a node without a role the
 * rounded box every diagram had before roles were drawn.
 */
export function DiagramNodeShape({ node }: { readonly node: CanvasDiagramNodeBox }) {
  if (node.shape === "decision") {
    const midX = node.x + node.width / 2;
    const midY = node.y + node.height / 2;
    return (
      <polygon
        data-shape="decision"
        points={`${midX},${node.y} ${node.x + node.width},${midY} ${midX},${node.y + node.height} ${node.x},${midY}`}
      />
    );
  }
  const radius = node.shape === "terminator" ? node.height / 2 : node.shape === "process" ? 2 : 6;
  return (
    <rect
      data-shape={node.shape}
      height={node.height}
      rx={radius}
      width={node.width}
      x={node.x}
      y={node.y}
    />
  );
}
