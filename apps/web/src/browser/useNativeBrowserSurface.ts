import { EmbeddedBrowserSurfaceOnFirstUse } from "./EmbeddedBrowserSurfaceOnFirstUse";
import { hasRendererOverlayOver } from "./rendererOverlaySelector";
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import type { BrowserSurfaceState, OctantHostBridge } from "../shell/hostBridge";

/**
 * Integer bounds for the native surface that never leave the window: the
 * host refuses a view whose edge lies outside its content area, and rounding
 * each side independently can push the right or bottom edge one pixel past it.
 * The top stays below the traffic-light strip the host reserves.
 */
export function boundsInsideViewport(
  rect: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  },
  viewportWidth: number,
  viewportHeight: number,
) {
  const maxRight = Math.max(1, Math.floor(viewportWidth));
  const maxBottom = Math.max(37, Math.floor(viewportHeight));
  const x = Math.min(Math.max(0, Math.floor(rect.left)), maxRight - 1);
  const y = Math.min(Math.max(36, Math.floor(rect.top)), maxBottom - 1);
  const right = Math.min(Math.max(x + 1, Math.floor(rect.right)), maxRight);
  const bottom = Math.min(Math.max(y + 1, Math.floor(rect.bottom)), maxBottom);
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Where a divider is being dragged. A native page is a window-level view that
 * takes the pointer from the renderer wherever it lies under it, so a page
 * whose edge lags the divider by a frame would swallow the drag. While a
 * divider is held, the page keeps a band clear of the pointer on its own side
 * of it: it follows the divider live, stays visible, and the drag never stalls.
 */
export interface NativeSurfaceResizeGuard {
  readonly axis: "x" | "y";
  /** The pointer's window coordinate along the axis. */
  readonly at: number;
}

export const NATIVE_SURFACE_RESIZE_GUARD_PX = 40;

let resizeGuard: NativeSurfaceResizeGuard | undefined;

/** Pulls a rectangle's near edge back from a held divider; the rest is untouched. */
export function rectClearOfResizeGuard(
  rect: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  },
  guard: NativeSurfaceResizeGuard | undefined,
) {
  if (guard === undefined) return rect;
  const [start, end] = guard.axis === "x" ? [rect.left, rect.right] : [rect.top, rect.bottom];
  const clear = NATIVE_SURFACE_RESIZE_GUARD_PX;
  // The page sits on the side of the pointer its centre is on.
  const next =
    (start + end) / 2 >= guard.at
      ? [Math.max(start, guard.at + clear), end]
      : [start, Math.min(end, guard.at - clear)];
  const [from, to] = next as [number, number];
  if (to - from < 1) return rect;
  // Named edges, not a spread: a DOMRect keeps them on its prototype.
  return guard.axis === "x"
    ? { left: from, top: rect.top, right: to, bottom: rect.bottom }
    : { left: rect.left, top: from, right: rect.right, bottom: to };
}

/** How long after a page first attaches its first picture is taken. */
const PICTURE_PREFETCH_MS = 1_500;

/** How far a native page stays from the floating Environment card's left edge. */
export const NATIVE_SURFACE_CARD_GAP_PX = 8;

type Rect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/**
 * A native page is a window-level view that DOM cannot cover, so the floating
 * Environment card, which stands over the last tool column, would be hidden
 * under a Browser page. While the card overlaps the page's rectangle the page
 * gives way: it ends the gap before the card's left edge, and the rest of the
 * column shows its own fill. A card as wide as the page leaves no side to give
 * way on, so the page starts below it instead. A card with no room beside it
 * or below it (a narrow last column it covers to the foot) leaves no page at
 * all, and the page leaves the window until the card moves or closes: given
 * its own rectangle back there, the page was drawn over the card and took its
 * clicks.
 */
export function rectClearOfEnvironmentCard(rect: Rect, card: Rect | undefined): Rect | undefined {
  if (card === undefined) return rect;
  const overlaps =
    card.left < rect.right &&
    card.right > rect.left &&
    card.top < rect.bottom &&
    card.bottom > rect.top;
  if (!overlaps) return rect;
  const right = card.left - NATIVE_SURFACE_CARD_GAP_PX;
  if (right - rect.left >= 1) {
    return { left: rect.left, top: rect.top, right, bottom: rect.bottom };
  }
  const top = card.bottom + NATIVE_SURFACE_CARD_GAP_PX;
  if (rect.bottom - top < 1) return undefined;
  return { left: rect.left, top, right: rect.right, bottom: rect.bottom };
}

let environmentCard: HTMLElement | undefined;

/**
 * The floating Environment card's element while it is on screen. Its mounting,
 * unmounting and resizing move the native page's edge, so each says so.
 */
export function setNativeSurfaceEnvironmentCard(next: HTMLElement | undefined): void {
  if (environmentCard === next) return;
  environmentCard = next;
  signalNativeSurfaceLayoutChange();
}

/** Where the card stands now, for a page to give way to; undefined while it is closed. */
export function nativeSurfaceEnvironmentCardRect(): Rect | undefined {
  return environmentCard?.getBoundingClientRect();
}

export function setNativeSurfaceResizeGuard(next: NativeSurfaceResizeGuard | undefined): void {
  if (resizeGuard?.axis === next?.axis && resizeGuard?.at === next?.at) return;
  resizeGuard = next;
  signalNativeSurfaceLayoutChange();
}

const layoutListeners = new Set<() => void>();
let layoutSignalFrame: number | undefined;

/**
 * Says that the layout around native surfaces changed. A native page is placed
 * by its element's rectangle, and the observers below see a size change, a
 * threshold crossing or a style edit, but not an element that keeps its size
 * and moves: a tile that changes places stayed drawn where it had been. Every
 * mounted surface answers by reading its bounds again, once per frame however
 * many callers signal.
 */
export function signalNativeSurfaceLayoutChange(): void {
  if (layoutSignalFrame !== undefined) return;
  layoutSignalFrame = requestAnimationFrame(() => {
    layoutSignalFrame = undefined;
    for (const listener of layoutListeners) listener();
  });
}

export interface NativeBrowserSurfaceInput {
  readonly hostBridge?: OctantHostBridge;
  /** The context to show, or undefined while there is nothing to attach. */
  readonly contextId?: string;
  readonly threadId?: string;
  /** Whether this surface should be on screen at all right now. */
  readonly enabled: boolean;
  /**
   * Renderer chrome that must not be covered. A native view is a sibling of
   * the whole window rather than a node in the document, so nothing the
   * renderer draws can be painted over it; while any of these is up the
   * surface leaves the window instead of sitting on top of a dialog.
   */
  readonly overlaySelector: string;
}

export interface NativeBrowserSurface {
  readonly embedded?: ReactNode;
  /**
   * The page's last picture while a menu, popover or dialog over it holds the
   * page out of the window, drawn inside the mount element; absent otherwise.
   */
  readonly cover?: ReactNode;
  /** Attach the element this ref lands on; its rectangle places the page. */
  readonly mount: React.RefObject<HTMLDivElement | null>;
  readonly state: BrowserSurfaceState | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
  /** Adopt a state the caller got back from a command, such as a tab switch. */
  readonly adopt: (state: BrowserSurfaceState) => void;
}

/**
 * Keep a native browsing surface sitting exactly where a renderer element is.
 *
 * The page is a real window-level view placed by absolute bounds, so it has to
 * be told where the element went on every resize, scroll, and layout change,
 * and taken out of the window entirely whenever the element is not on screen.
 * Attaching can also finish after the element is gone, so an attach that lands
 * late detaches instead of leaving a page floating over the shell.
 */
/**
 * Whether a maximized side panel covers the element: the thread column and the
 * bottom panel are only hidden, so their native pages keep a rectangle and
 * would stay painted over the panel. The side panel's own pages stand.
 */
export function coveredByMaximizedSidePanel(element: Element): boolean {
  return (
    element.closest('[data-side-panel-maximized="true"]') !== null &&
    element.closest(".right-utility-dock") === null
  );
}

export function useNativeBrowserSurface(input: NativeBrowserSurfaceInput): NativeBrowserSurface {
  const mount = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<BrowserSurfaceState>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [embedded, setEmbedded] = useState<boolean>();
  // Whether an overlay over the page holds it out of the window, and the
  // page's last picture to stand in its place meanwhile.
  const [covered, setCovered] = useState(false);
  const [picture, setPicture] = useState<{ readonly contextId: string; readonly src: string }>();
  const bridge = input.hostBridge;
  const contextId = input.contextId;
  const threadId = input.threadId;

  useEffect(() => {
    let current = true;
    if (bridge?.getHostCapabilities === undefined) {
      setEmbedded(false);
      return;
    }
    void Promise.resolve(bridge.getHostCapabilities()).then(
      (capabilities) => {
        if (current) setEmbedded(capabilities.embeddedBrowserSupported === true);
      },
      () => {
        if (current) setEmbedded(false);
      },
    );
    return () => {
      current = false;
    };
  }, [bridge]);

  useEffect(() => {
    if (bridge?.subscribeBrowserSurfaceState === undefined) return;
    return bridge.subscribeBrowserSurfaceState((next) => {
      if (next.contextId === contextId) setState(next);
    });
  }, [bridge, contextId]);

  useEffect(() => {
    const element = mount.current;
    const attach = bridge?.attachBrowserSurface;
    const update = bridge?.updateBrowserSurfaceBounds;
    const detach = bridge?.detachBrowserSurface;
    if (
      !input.enabled ||
      embedded !== false ||
      attach === undefined ||
      update === undefined ||
      detach === undefined ||
      element === null ||
      contextId === undefined ||
      threadId === undefined
    ) {
      return;
    }
    let disposed = false;
    let attached = false;
    // The page's picture comes from the host, which captures a page out of
    // the window as well; a picture taken a moment ago answers nothing and the
    // one held stays.
    const capture = bridge?.captureBrowserSurfacePreview;
    let prefetch: ReturnType<typeof setTimeout> | undefined;
    const takePicture = () => {
      if (capture === undefined) return;
      void capture({ contextId, threadId }).then(
        (src) => {
          if (!disposed && src !== undefined) setPicture({ contextId, src });
        },
        () => undefined,
      );
    };
    const coveredByOverlay = () =>
      element.getClientRects().length > 0 && hasRendererOverlayOver(input.overlaySelector, element);
    // Where the page may stand; nothing while the Environment card covers it.
    const pageRect = () =>
      rectClearOfEnvironmentCard(
        rectClearOfResizeGuard(element.getBoundingClientRect(), resizeGuard),
        nativeSurfaceEnvironmentCardRect(),
      );
    const request = (rect: Rect) => ({
      contextId,
      threadId,
      bounds: boundsInsideViewport(rect, window.innerWidth, window.innerHeight),
    });
    // The bounds last sent, and "" while no page stands, so the next rectangle
    // the layout gives always reaches the host.
    let sentBounds = "";
    // Whether the last pass left no page standing. Coverage can change with the
    // bounds unchanged (a maximized side panel hides the column but keeps its
    // rectangle), so the bounds alone cannot say a pass is due.
    let standing = false;
    const sentFor = (rect: Rect | undefined) =>
      rect === undefined ? "" : JSON.stringify(request(rect).bounds);
    const shouldDetach = () =>
      element.getClientRects().length === 0 ||
      coveredByMaximizedSidePanel(element) ||
      hasRendererOverlayOver(input.overlaySelector, element) ||
      pageRect() === undefined;
    // One pass at a time, and one more when something asked during it. Passes
    // used to overlap: a detach still in flight when the overlay went away let
    // an attach overtake it, and the host then removed the page the renderer
    // believed it had shown, leaving a toolbar over an empty tile for good.
    let running = false;
    let again = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const sync = async (): Promise<void> => {
      if (disposed) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          await pass();
        } while (again && !disposed);
      } finally {
        running = false;
      }
    };
    const pass = async () => {
      if (disposed) return;
      const rect = shouldDetach() ? undefined : pageRect();
      standing = rect !== undefined;
      if (rect === undefined) {
        sentBounds = "";
        const overlay = coveredByOverlay();
        setCovered(overlay);
        if (attached) {
          attached = false;
          await detach({ contextId, threadId }).catch(() => undefined);
          // The picture shows the page as it stood when the menu came up.
          if (overlay && !disposed) takePicture();
        }
        return;
      }
      try {
        const nextBounds = sentFor(rect);
        if (!attached) {
          const attachedState = await attach(request(rect));
          if (disposed || shouldDetach()) {
            sentBounds = "";
            await detach({ contextId, threadId }).catch(() => undefined);
            if (!disposed) setCovered(coveredByOverlay());
            return;
          }
          sentBounds = nextBounds;
          attached = true;
          setState(attachedState);
          setCovered(false);
          // One picture early, so the first menu over the page already has
          // one to show instead of an empty pane while the capture runs.
          if (prefetch === undefined) prefetch = setTimeout(takePicture, PICTURE_PREFETCH_MS);
        } else {
          if (nextBounds === sentBounds) return;
          try {
            await update(request(rect));
            sentBounds = nextBounds;
          } catch {
            // The host refused these bounds (a rectangle caught mid-layout, a
            // beat outside the window). The page is still where it was, so it
            // stays attached and the next pass sends the settled rectangle.
            retryTimer = setTimeout(() => void sync(), 100);
            return;
          }
        }
        if (!disposed) setFailed(false);
      } catch {
        sentBounds = "";
        attached = false;
        if (!disposed) setFailed(true);
      }
    };
    let layoutFrame: number | undefined;
    const scheduleLayoutCheck = () => {
      if (layoutFrame !== undefined) return;
      layoutFrame = requestAnimationFrame(() => {
        layoutFrame = undefined;
        onLayoutChange();
      });
    };
    const resize = new ResizeObserver(scheduleLayoutCheck);
    const visibility = new IntersectionObserver(scheduleLayoutCheck);
    // Every DOM insertion anywhere in the document reached here, streamed
    // transcript text included, and each one cost a bridge call. Skip pure
    // transcript mutations, coalesce to one check per frame, and sync only
    // when an overlay opened or closed.
    let overlayOpen = hasRendererOverlayOver(input.overlaySelector, element);
    let overlayFrame: number | undefined;
    const overlays = new MutationObserver((records) => {
      if (overlayFrame !== undefined) return;
      const relevant = records.some((record) => {
        if (!(record.target instanceof Element)) return true;
        if (
          record.target.closest(
            "[data-transcript-window], .xterm, .monaco-editor, .composer-input",
          ) !== null &&
          !record.target.matches(input.overlaySelector)
        ) {
          if (record.type !== "childList") return false;
          for (const node of record.addedNodes) {
            if (node instanceof Element && node.matches(input.overlaySelector)) return true;
          }
          for (const node of record.removedNodes) {
            if (node instanceof Element && node.matches(input.overlaySelector)) return true;
          }
          return false;
        }
        return true;
      });
      if (!relevant) return;
      overlayFrame = requestAnimationFrame(() => {
        overlayFrame = undefined;
        const open = hasRendererOverlayOver(input.overlaySelector, element);
        if (open === overlayOpen) return;
        overlayOpen = open;
        void sync();
      });
    });
    const layout = new MutationObserver(scheduleLayoutCheck);
    resize.observe(element);
    visibility.observe(element);
    // Some overlays open by toggling `hidden` rather than by insertion, and
    // the narrow-viewport sidebar drawer toggles `data-sidebar-drawer-open`. A
    // popup is placed by its style after it is inserted, which can move it
    // onto the page or off it.
    overlays.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "data-sidebar-drawer-open", "style"],
    });
    layout.observe(element.parentElement ?? element, {
      attributes: true,
      attributeFilter: ["class", "style"],
      subtree: true,
    });
    const shellFrame = element.closest(".shell-frame");
    if (shellFrame !== null) {
      // Shell column shifts (such as opening Navigator beside the workspace)
      // toggle classes on .shell-frame and can translate the Browser viewport
      // without changing its width or height.
      layout.observe(shellFrame, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
    // The side panel maximizing sets this attribute on the workspace layer,
    // above the subtree watched for class and style changes.
    const workspaceLayer = element.closest(".workspace-layer");
    const maximized = new MutationObserver(() => onLayoutChange());
    if (workspaceLayer !== null) {
      maximized.observe(workspaceLayer, {
        attributes: true,
        attributeFilter: ["data-side-panel-maximized"],
      });
    }
    window.addEventListener("resize", scheduleLayoutCheck);
    // A signal costs a bridge call only when this surface's rectangle moved or
    // it should now stand where it did not, or the reverse.
    function onLayoutChange() {
      if (shouldDetach() === standing || sentFor(pageRect()) !== sentBounds) void sync();
    }
    layoutListeners.add(onLayoutChange);
    void sync();
    return () => {
      disposed = true;
      if (layoutFrame !== undefined) cancelAnimationFrame(layoutFrame);
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      if (prefetch !== undefined) clearTimeout(prefetch);
      setCovered(false);
      layoutListeners.delete(onLayoutChange);
      resize.disconnect();
      visibility.disconnect();
      overlays.disconnect();
      if (overlayFrame !== undefined) cancelAnimationFrame(overlayFrame);
      layout.disconnect();
      maximized.disconnect();
      window.removeEventListener("resize", scheduleLayoutCheck);
      if (attached) void detach({ contextId, threadId }).catch(() => undefined);
    };
  }, [attempt, bridge, contextId, input.enabled, input.overlaySelector, embedded, threadId]);

  return {
    ...(covered && picture !== undefined && picture.contextId === contextId
      ? {
          cover: createElement("img", {
            alt: "",
            "aria-hidden": true,
            className: "native-page-picture",
            draggable: false,
            src: picture.src,
          }),
        }
      : {}),
    ...(embedded === true &&
    input.enabled &&
    bridge?.presentBrowser !== undefined &&
    contextId !== undefined &&
    threadId !== undefined
      ? {
          embedded: createElement(EmbeddedBrowserSurfaceOnFirstUse, {
            bridge,
            contextId,
            threadId,
            overlaySelector: input.overlaySelector,
            onState: setState,
          }),
        }
      : {}),
    mount,
    state,
    failed,
    retry: () => setAttempt((previous) => previous + 1),
    adopt: setState,
  };
}
