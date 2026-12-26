import {
  Activity,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  setNativeSurfaceResizeGuard,
  signalNativeSurfaceLayoutChange,
} from "../browser/useNativeBrowserSurface";
import { DockBarRow, useFoldedControls } from "./DockBarRow";
import { DockBarContext, FocusedDockToolContext, useDockBarSlot } from "./dockBarControls";
import { MIN_DOCK_SPLIT_SHARE } from "./rightUtilityDockSelection";
import { DOCK_COLUMN_MIN_WIDTH, type RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

/** A side is never shorter than this when the two sides stack. */
const MIN_STACKED_HEIGHT = 140;
/**
 * The two sides of a split stand side by side when the panel holds each at its
 * floor (less a pixel or two of rounding); narrower, they stack. The panel asks
 * for that width when it splits, so stacking is only what a window too small
 * for it gets.
 */
const SIDE_BY_SIDE_WIDTH = 2 * DOCK_COLUMN_MIN_WIDTH - 2;
const KEY_STEP = 0.02;
const KEY_STEP_LARGE = 0.08;
const DIVIDER_HIT = 8;

/** What the panel knows about one shown tool; the pane draws the frame around it. */
export interface SidePanelPaneContent {
  /** Stable while the tool stays shown, so moving it to the other side remounts nothing. */
  readonly key: string;
  readonly label: string;
  readonly surface: RightUtilityDockSurfaceId;
  readonly children: ReactNode;
  /** The tool's own panel: its class names and inset marker. */
  readonly bodyClassName: string;
  readonly inset: boolean;
  /** The pane shows the panel's own state (a tool it cannot show), centred. */
  readonly state?: boolean;
}

export interface SidePanelPanesProps {
  /** One tab, or the two sides of a split in order. */
  readonly shownTabIds: ReadonlyArray<string>;
  /** The leading side's fraction of the width while split. */
  readonly share: number;
  /** The tab in front: its pane is the one the palette's tool commands address. */
  readonly focusedTabId: string | undefined;
  /** Receives focus when a tool comes to the front. */
  readonly panelRef?: Ref<HTMLElement>;
  readonly renderPane: (tabId: string) => SidePanelPaneContent | undefined;
  readonly onFocusPane: (tabId: string) => void;
  readonly onResizeSplit: (share: number) => void;
  /**
   * Given while the two panes are two of the Browser's pages: receives the
   * element over both, where the page in front draws their one toolbar.
   */
  readonly headRef?: ((node: HTMLElement | null) => void) | undefined;
}

/**
 * The panel's body: the tab in front, or the two sides of a split with a line
 * between them. Panes are positioned rather than nested, and keyed by their
 * tool, so a tool that moves to the other side, or whose neighbour leaves, is
 * never remounted: a simulator or a page would lose its session.
 */
export function SidePanelPanes(props: SidePanelPanesProps) {
  const area = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const [stacked, setStacked] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const split = props.shownTabIds.length === 2;
  const pages = split && props.headRef !== undefined;

  useLayoutEffect(() => {
    const node = area.current;
    if (node === null) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setSize((current) =>
        current.width === rect.width && current.height === rect.height
          ? current
          : { width: rect.width, height: rect.height },
      );
      setStacked(split && node.clientWidth > 0 && node.clientWidth < SIDE_BY_SIDE_WIDTH);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [split]);

  const extent = stacked ? size.height : size.width;
  const floor = Math.min(
    0.5,
    Math.max(
      MIN_DOCK_SPLIT_SHARE,
      extent > 0 ? (stacked ? MIN_STACKED_HEIGHT : DOCK_COLUMN_MIN_WIDTH) / extent : 0,
    ),
  );
  const share = split ? Math.min(1 - floor, Math.max(floor, preview ?? props.share)) : 1;
  const boxes = props.shownTabIds.map((tabId, index) => ({
    tabId,
    start: index === 0 ? 0 : share,
    size: index === 0 ? share : 1 - share,
  }));
  // A document takes the place of Files in an unsplit dock. Suspend the
  // existing Files pane so its effects stop while its editor tabs survive.
  // A closed Files tab or a different tool ends this temporary suspension.
  const panes = boxes.map((box) => ({ ...box, content: props.renderPane(box.tabId) }));
  const shownFiles = panes.find((pane) => pane.content?.surface === "files")?.tabId;
  const [lastFiles, setLastFiles] = useState<string>();
  const behindDocument =
    shownFiles === undefined &&
    lastFiles !== undefined &&
    panes.some((pane) => pane.content?.surface === "document")
      ? props.renderPane(lastFiles)
      : undefined;
  const paused =
    behindDocument?.surface === "files" && !behindDocument.state ? lastFiles : undefined;
  useLayoutEffect(() => setLastFiles(shownFiles ?? paused), [shownFiles, paused]);
  if (paused !== undefined)
    panes.push({ tabId: paused, start: 0, size: 1, content: behindDocument });

  const labelOf = (tabId: string | undefined) =>
    (tabId === undefined ? undefined : props.renderPane(tabId)?.label) ?? "tool";

  // A native page is placed by its element's rectangle, which no observer sees
  // change when a pane keeps its size and only moves.
  const boxKey = `${stacked}|${pages}|${boxes.map((box) => `${box.tabId}:${box.start.toFixed(4)}`).join(";")}`;
  useLayoutEffect(() => {
    signalNativeSurfaceLayoutChange();
  }, [boxKey]);

  return (
    <div
      className="dock-tiles"
      data-pages={pages ? "true" : undefined}
      data-stacked={stacked ? "true" : undefined}
    >
      {pages ? (
        <div className="browser-workspace browser-workspace--head" ref={props.headRef} />
      ) : null}
      <div className="dock-tiles__surface" ref={area}>
        {panes.map(({ tabId, start, size: span, content }) => {
          if (content === undefined) return null;
          const pane = (
            <SidePanelPane
              content={content}
              focused={tabId === props.focusedTabId}
              leading={stacked || start === 0}
              top={!stacked || start === 0}
              key={`pane:${content.key}`}
              onFocus={() => {
                if (tabId !== props.focusedTabId) props.onFocusPane(tabId);
              }}
              panelRef={tabId === props.focusedTabId ? props.panelRef : undefined}
              style={
                stacked
                  ? { left: 0, width: "100%", top: percent(start), height: percent(span) }
                  : { top: 0, height: "100%", left: percent(start), width: percent(span) }
              }
            />
          );
          return content.surface === "files" ? (
            <Activity key={content.key} mode={paused === tabId ? "hidden" : "visible"}>
              {pane}
            </Activity>
          ) : (
            pane
          );
        })}
        {split ? (
          <SplitDivider
            floor={floor}
            label={`Resize ${labelOf(props.shownTabIds[0])} and ${labelOf(props.shownTabIds[1])}`}
            onCancel={() => setPreview(undefined)}
            onCommit={(next) => {
              setPreview(undefined);
              props.onResizeSplit(next);
            }}
            onDraggingChange={setDragging}
            onPreview={setPreview}
            orientation={stacked ? "horizontal" : "vertical"}
            share={share}
            sizeOf={() => (stacked ? size.height : size.width)}
          />
        ) : null}
        {/* Keeps the pointer on the panel while the line between the sides is
            held. It is not in the renderer's overlay selector, so a native
            Browser page stays in the window and follows the line, its own
            bounds holding it clear of the pointer (see the rule in dock.css). */}
        {dragging ? <div aria-hidden="true" className="dock-tiles__resize-shield" /> : null}
      </div>
    </div>
  );
}

function SidePanelPane(props: {
  readonly content: SidePanelPaneContent;
  readonly focused: boolean;
  /** The pane stands on the panel's leading edge, whose line the panel draws. */
  readonly leading: boolean;
  /** The pane stands right under the panel's bar, whose rule the bar draws. */
  readonly top: boolean;
  readonly onFocus: () => void;
  readonly panelRef: Ref<HTMLElement> | undefined;
  readonly style: CSSProperties;
}) {
  const element = useRef<HTMLElement | null>(null);
  const onFocus = useRef(props.onFocus);
  onFocus.current = props.onFocus;
  // Re-set on pointer/focus even when already the focused pane: the bottom
  // panel's own publication may have taken the palette's slot since.
  const republish = useRef<() => void>(() => undefined);
  // Native listeners: a tool can portal part of its panel into its pane, and
  // React's synthetic events from a portal bubble through the React tree (the
  // thread pane that rendered it), never through the pane. The DOM sees both.
  useEffect(() => {
    const node = element.current;
    if (node === null) return;
    const focus = () => {
      onFocus.current();
      republish.current();
    };
    node.addEventListener("pointerdown", focus, true);
    node.addEventListener("focusin", focus, true);
    return () => {
      node.removeEventListener("pointerdown", focus, true);
      node.removeEventListener("focusin", focus, true);
    };
  }, []);
  const { host: barHost, items: barItems, leadRef } = useDockBarSlot("side");
  // The focused pane's controls are the palette's tool commands: publishing
  // them here keeps the palette invoking the bar's own registered callbacks.
  const focusedDockTool = useContext(FocusedDockToolContext);
  const commandOwner = useId();
  // Content updates publish without promoting: a background pane's fresh
  // controls cannot steal the palette from the owner the person is in.
  useEffect(() => {
    if (focusedDockTool === undefined) return;
    // A tool that drops its controls publishes an empty source, not silence:
    // while it is the addressed owner its former commands leave the palette.
    focusedDockTool.set(commandOwner, {
      toolLabel: props.content.label,
      items: barItems ?? [],
    });
  }, [commandOwner, focusedDockTool, barItems, props.content.label]);
  // Becoming the focused pane promotes this owner; only unmount clears the
  // publication, so a control refresh never re-asserts it.
  useEffect(() => {
    if (focusedDockTool === undefined || !props.focused) return;
    focusedDockTool.focus(commandOwner);
  }, [commandOwner, focusedDockTool, props.focused]);
  useEffect(() => {
    if (focusedDockTool === undefined) return;
    republish.current = () => focusedDockTool.focus(commandOwner);
    return () => {
      republish.current = () => undefined;
      focusedDockTool.set(commandOwner, undefined);
    };
  }, [commandOwner, focusedDockTool]);
  // A bar holding nothing but the tool's More menu was a 32px strip with one
  // "…" at its end (the Terminal's). It draws no bar only when the tool's own
  // context menu offers the same entries; a turn's Review has no such menu,
  // so its layout and whitespace settings would be left to the palette alone.
  const only = barItems?.length === 1 ? barItems[0] : undefined;
  const shownItems =
    only?.kind === "menu" && only.alsoInContextMenu === true ? [] : (barItems ?? []);
  const bar = useRef<HTMLDivElement>(null);
  const folded = useFoldedControls(bar, shownItems, 0);
  const { content } = props;
  return (
    <section
      aria-label={content.label}
      className="dock-tile"
      data-dock-tile={content.surface}
      data-focused={props.focused ? "true" : undefined}
      data-leading={props.leading ? "true" : undefined}
      data-top={props.top ? "true" : undefined}
      ref={(node) => {
        element.current = node;
        const forward = props.panelRef;
        if (typeof forward === "function") forward(node);
        else if (forward !== undefined && forward !== null) forward.current = node;
      }}
      style={props.style}
      tabIndex={-1}
    >
      {/* The tool's own tabs and controls. Its name is its tab's, which also
          marks both sides of a split and which of them takes commands. */}
      <div
        className="dock-tile__bar"
        data-fold={folded}
        data-has-controls={shownItems.length > 0 ? "true" : undefined}
        ref={bar}
      >
        <div className="dock-tile__lead">
          <div className="dock-tile__lead-slot" ref={leadRef} />
        </div>
        <DockBarRow fold={folded} items={shownItems} toolLabel={content.label} />
      </div>
      <DockBarContext.Provider value={barHost}>
        <div
          className={content.bodyClassName}
          data-dock-inset={content.inset ? "true" : undefined}
          data-dock-state={content.state === true ? "true" : undefined}
        >
          {content.children}
        </div>
      </DockBarContext.Provider>
    </section>
  );
}

/**
 * The line between the two sides. Pointer drags are captured, previewed
 * locally and committed once on release, as the panel's own edge is; arrow
 * keys commit a step each, Home and End go to the ends the floors allow, and
 * a double click goes back to an even split.
 */
function SplitDivider(props: {
  readonly share: number;
  readonly floor: number;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onCommit: (share: number) => void;
  readonly onDraggingChange: (dragging: boolean) => void;
  readonly onPreview: (share: number) => void;
  readonly orientation: "vertical" | "horizontal";
  /** The pixel size of the span the two sides divide. */
  readonly sizeOf: () => number;
}) {
  const drag = useRef<
    | {
        readonly pointerId: number;
        readonly start: number;
        readonly size: number;
        readonly first: number;
        readonly target: HTMLElement;
        last?: number;
      }
    | undefined
  >(undefined);
  const latest = useRef(props);
  latest.current = props;
  // Escape abandons a drag in progress: the previewed sizes go, the stored ones
  // stay, and releasing the pointer afterwards commits nothing.
  const escape = useRef((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || drag.current === undefined) return;
    event.preventDefault();
    const current = drag.current;
    drag.current = undefined;
    window.removeEventListener("keydown", escape.current);
    try {
      current.target.releasePointerCapture?.(current.pointerId);
    } catch {
      // The pointer was already released.
    }
    latest.current.onDraggingChange(false);
    setNativeSurfaceResizeGuard(undefined);
    latest.current.onCancel();
  });
  useEffect(
    () => () => {
      window.removeEventListener("keydown", escape.current);
      if (drag.current === undefined) return;
      drag.current = undefined;
      latest.current.onDraggingChange(false);
      setNativeSurfaceResizeGuard(undefined);
      latest.current.onCancel();
    },
    [],
  );
  const vertical = props.orientation === "vertical";
  const clamp = (share: number) => Math.min(1 - props.floor, Math.max(props.floor, share));

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = {
      pointerId: event.pointerId,
      start: vertical ? event.clientX : event.clientY,
      size: props.sizeOf(),
      first: props.share,
      target: event.currentTarget,
    };
    window.addEventListener("keydown", escape.current);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    props.onDraggingChange(true);
    setNativeSurfaceResizeGuard({
      axis: vertical ? "x" : "y",
      at: vertical ? event.clientX : event.clientY,
    });
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current === undefined || current.pointerId !== event.pointerId || current.size <= 0) return;
    const delta = ((vertical ? event.clientX : event.clientY) - current.start) / current.size;
    const next = clamp(current.first + delta);
    current.last = next;
    setNativeSurfaceResizeGuard({
      axis: vertical ? "x" : "y",
      at: vertical ? event.clientX : event.clientY,
    });
    props.onPreview(next);
  }

  function finish(event: ReactPointerEvent<HTMLDivElement>, commit: boolean) {
    const current = drag.current;
    if (current === undefined || current.pointerId !== event.pointerId) return;
    drag.current = undefined;
    window.removeEventListener("keydown", escape.current);
    props.onDraggingChange(false);
    setNativeSurfaceResizeGuard(undefined);
    if (commit && current.last !== undefined) props.onCommit(current.last);
    else props.onCancel();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const grows = vertical ? "ArrowRight" : "ArrowDown";
    const shrinks = vertical ? "ArrowLeft" : "ArrowUp";
    let target: number;
    if (event.key === "Home") target = 0;
    else if (event.key === "End") target = 1;
    else if (event.key === grows || event.key === shrinks) {
      const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
      target = props.share + (event.key === grows ? step : -step);
    } else return;
    event.preventDefault();
    const next = clamp(target);
    if (next !== props.share) props.onCommit(next);
  }

  const style: CSSProperties = vertical
    ? {
        left: `calc(${percent(props.share)} - ${DIVIDER_HIT / 2}px)`,
        top: 0,
        height: "100%",
        width: DIVIDER_HIT,
      }
    : {
        left: 0,
        top: `calc(${percent(props.share)} - ${DIVIDER_HIT / 2}px)`,
        width: "100%",
        height: DIVIDER_HIT,
      };
  return (
    <div
      aria-label={props.label}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuemax={Math.round((1 - props.floor) * 100)}
      aria-valuemin={Math.round(props.floor * 100)}
      aria-valuenow={Math.round(props.share * 100)}
      aria-valuetext={`${Math.round(props.share * 100)} percent`}
      className="dock-tiles__divider window-no-drag"
      data-orientation={props.orientation}
      onDoubleClick={() => {
        if (props.share !== 0.5) props.onCommit(clamp(0.5));
      }}
      onKeyDown={onKeyDown}
      onLostPointerCapture={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, true)}
      role="separator"
      style={style}
      tabIndex={0}
    />
  );
}

function percent(fraction: number): string {
  return `${fraction * 100}%`;
}
