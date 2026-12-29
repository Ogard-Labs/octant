import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { moveWithinTabList } from "../ui/base/radioGroupKeys";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserAutomationSnapshot } from "@octant/contracts/browser-automation-rpc";
import { decodeBrowserThreadId } from "@octant/contracts/browser-automation";
import { decodeWorkspaceTabId, type WorkspaceTab } from "@octant/contracts/shell";
import {
  ANY_BROWSER_ORIGIN,
  MAX_BROWSER_TABS_PER_CONTEXT,
} from "@octant/contracts/browser-automation";
import type { ZenResearchDock as ZenResearchDockBinding } from "@octant/contracts/zen";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Globe,
  LoaderCircle,
  Plus,
  RotateCw,
  ShieldCheck,
  X,
} from "../ui/icons";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { BrowserWorkspace } from "../browser/BrowserWorkspace";
import { makeBrowserToolAction, normalizeBrowserUrl } from "../browser/browserNavigation";
import { RENDERER_OVERLAY_SELECTOR } from "../browser/rendererOverlaySelector";
import {
  setNativeSurfaceResizeGuard,
  useNativeBrowserSurface,
} from "../browser/useNativeBrowserSurface";
import { useBrowserSurfaceTabIcons } from "../browser/tabIcons";
import { PageFavicon } from "../shell/PageFavicon";
import { ResizeDragShield } from "../shell/ShellResizeHandle";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";

const ZEN_RESEARCH_BROWSER_TAB_ID = decodeWorkspaceTabId("90000000-0000-4000-8000-000000000008");

export interface ZenResearchDockProps {
  readonly client: BrowserAutomationClient;
  readonly hostBridge?: OctantHostBridge;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /**
   * The dock as the space holds it. The bound source context is the thread the
   * page belongs to; the dock shows that thread's browsing context and works
   * under its authority, never the space's.
   */
  readonly dock: ZenResearchDockBinding;
  /** The thread the browser belongs to, said in its title bar once it is known. */
  readonly threadTitle?: string;
  readonly onCollapse: (collapsed: boolean) => void;
  readonly onUndock: () => void;
}

type ResearchDrag = {
  readonly startX: number;
  readonly startY: number;
  readonly offsetX: number;
  readonly offsetY: number;
  /** Which edges a resize moves; absent for a move. */
  readonly edge?: "w" | "s" | "sw";
  readonly width: number;
  readonly height: number;
  readonly baseLeft: number;
  readonly baseTop: number;
  readonly hasLayout: boolean;
};

/* The browser is a window like the cards: it moves by its bar and sizes from
   the edges away from the side it is anchored to. The size is this session's,
   like the position; the thread's browser binding is unchanged by either. */
const RESEARCH_MIN_WIDTH = 320;
const RESEARCH_MAX_WIDTH = 1600;
const RESEARCH_MIN_HEIGHT = 240;
/** Matches `boundsInsideViewport` in `useNativeBrowserSurface`: stays clear of the window traffic-light strip. */
const RESEARCH_MIN_TOP = 36;

function clampDragOffset(
  rawX: number,
  rawY: number,
  drag: ResearchDrag,
): { readonly x: number; readonly y: number } {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  if (drag.hasLayout) {
    const minX = -drag.baseLeft;
    const maxX = Math.max(minX, viewportWidth - drag.width - drag.baseLeft);
    const minY = RESEARCH_MIN_TOP - drag.baseTop;
    const maxY = Math.max(minY, viewportHeight - drag.height - drag.baseTop);
    return {
      x: Math.min(maxX, Math.max(minX, rawX)),
      y: Math.min(maxY, Math.max(minY, rawY)),
    };
  }
  const maxSpanX = Math.max(0, viewportWidth - drag.width);
  const maxSpanY = Math.max(0, viewportHeight - drag.height);
  return {
    x: Math.min(maxSpanX, Math.max(-maxSpanX, rawX)),
    y: Math.min(maxSpanY, Math.max(-maxSpanY, rawY)),
  };
}

function guardForDrag(
  edge: ResearchDrag["edge"],
  clientX: number,
  clientY: number,
): { readonly axis: "x" | "y"; readonly at: number } {
  if (edge === "s") return { axis: "y", at: clientY };
  if (edge === "w" || edge === "sw") return { axis: "x", at: clientX };
  return { axis: "y", at: clientY };
}

/**
 * A research browser docked to the edge of a focus zone space.
 *
 * Docked rather than pinned to the canvas: the page is a live native view the
 * host places by absolute window bounds, and the canvas draws its cards under
 * a CSS transform, so a page arranged among them would be positioned by the
 * canvas's last pan rather than by where it appears. Everything here — rail,
 * address, page — lives outside that transform.
 *
 * Its tabs are real pages of one browsing context, opened by the host, so they
 * share that context's session: a sign-in in one is a sign-in in the next, as
 * it is in any browser profile. Opening a tab and following a link are the
 * person's own actions and reach the page through the host's navigation
 * admission; neither adds anything the agent may act on. The dock starts on
 * the space edge, and its header can move the renderer/native rectangle for
 * the current Zen session without changing the thread-owned browser binding.
 */
export function ZenResearchDock(props: ZenResearchDockProps) {
  const [address, setAddress] = useState("https://example.com");
  const [snapshot, setSnapshot] = useState<BrowserAutomationSnapshot>();
  const [message, setMessage] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [nativeSupported, setNativeSupported] = useState<boolean>();
  const fallbackStop = useRef<Promise<void> | undefined>(undefined);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<ResearchDrag>();
  const [size, setSize] = useState<{ readonly width: number; readonly height?: number }>({
    width: props.dock.width,
  });
  const rootRef = useRef<HTMLElement>(null);
  const context = snapshot?.context;
  const active = context?.state === "active";
  const threadId = String(props.dock.sourceContext.threadId);
  // The dock holds the thread as the source context names it; the browsing
  // context names the same thread under its own brand. Decoding rather than
  // casting keeps that one identity honest at the seam.
  const browserThreadId = decodeBrowserThreadId(threadId);
  const browserTab: Extract<WorkspaceTab, { kind: "browser" }> = {
    kind: "browser",
    id: ZEN_RESEARCH_BROWSER_TAB_ID,
    mode:
      props.dock.sourceContext.threadKind === THREAD_ROUTE.folder
        ? THREAD_ROUTE.folder
        : THREAD_ROUTE.checkout,
    title: "Browser",
    threadId: browserThreadId,
  };
  useEffect(() => {
    let active = true;
    void Promise.resolve(props.hostBridge?.getHostCapabilities?.()).then((capabilities) => {
      if (active) setNativeSupported(capabilities?.liveBrowserSupported === true);
    });
    return () => {
      active = false;
    };
  }, [props.hostBridge]);
  const surface = useNativeBrowserSurface({
    ...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge }),
    ...(context === undefined ? {} : { contextId: String(context.contextId) }),
    threadId,
    enabled: nativeSupported === true && active && !props.dock.collapsed,
    overlaySelector: RENDERER_OVERLAY_SELECTOR,
  });
  const state = surface.state;
  // A host that reports no tabs is showing exactly one page; the rail says so
  // rather than pretending the context has none.
  const tabs = state?.tabs ?? [];
  // Every rail tab shows its own icon, including a background tab the person
  // has not opened yet; the read re-runs when the host publishes new state.
  const tabIcons = useBrowserSurfaceTabIcons({
    contextIds: context === undefined ? [] : [String(context.contextId)],
    hostBridge: props.hostBridge,
    refreshKey: state,
    threadId,
  });
  const railIcons = context === undefined ? undefined : tabIcons.get(String(context.contextId));
  const canOpenTab =
    props.hostBridge?.tabBrowserSurface !== undefined && tabs.length < MAX_BROWSER_TABS_PER_CONTEXT;

  const draggingRef = useRef(false);
  draggingRef.current = drag !== undefined;

  useEffect(() => {
    if (props.dock.collapsed && draggingRef.current) {
      setDrag(undefined);
      setNativeSurfaceResizeGuard(undefined);
    }
  }, [props.dock.collapsed]);

  useEffect(() => {
    function handleWindowBlur(): void {
      if (!draggingRef.current) return;
      setDrag(undefined);
      setNativeSurfaceResizeGuard(undefined);
    }
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("blur", handleWindowBlur);
      if (draggingRef.current) setNativeSurfaceResizeGuard(undefined);
    };
  }, []);

  function readDragMetrics(): {
    readonly width: number;
    readonly height: number;
    readonly baseLeft: number;
    readonly baseTop: number;
    readonly hasLayout: boolean;
  } {
    const rect = rootRef.current?.getBoundingClientRect();
    const hasLayout = rect !== undefined && rect.width > 0 && rect.height > 0;
    return {
      width: hasLayout ? rect.width : size.width,
      height: hasLayout
        ? rect.height
        : rootRef.current?.offsetHeight || size.height || RESEARCH_MIN_HEIGHT,
      baseLeft: hasLayout ? rect.left - dragOffset.x : 0,
      baseTop: hasLayout ? rect.top - dragOffset.y : 0,
      hasLayout,
    };
  }

  function beginMove(event: PointerEvent<HTMLElement>): void {
    if (event.button !== 0) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.closest("button, input") !== null) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is unavailable in the DOM test environment; bubbling
      // pointer events still keep the drag deterministic there.
    }
    const metrics = readDragMetrics();
    setNativeSurfaceResizeGuard(guardForDrag(undefined, event.clientX, event.clientY));
    setDrag({
      startX: event.clientX,
      startY: event.clientY,
      offsetX: dragOffset.x,
      offsetY: dragOffset.y,
      ...metrics,
    });
  }

  function beginResize(event: PointerEvent<HTMLElement>, edge: "w" | "s" | "sw"): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // See beginMove.
    }
    const metrics = readDragMetrics();
    setNativeSurfaceResizeGuard(guardForDrag(edge, event.clientX, event.clientY));
    setDrag({
      startX: event.clientX,
      startY: event.clientY,
      offsetX: dragOffset.x,
      offsetY: dragOffset.y,
      edge,
      ...metrics,
    });
  }

  function move(event: PointerEvent<HTMLElement>): void {
    if (drag === undefined) return;
    setNativeSurfaceResizeGuard(guardForDrag(drag.edge, event.clientX, event.clientY));
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.edge === undefined) {
      setDragOffset(clampDragOffset(drag.offsetX + dx, drag.offsetY + dy, drag));
      return;
    }
    // Anchored at its right edge, the window grows leftward as its left edge
    // is pulled, so only the width changes; cap growth so it never leaves the viewport.
    const maxWidth = drag.hasLayout
      ? Math.min(
          RESEARCH_MAX_WIDTH,
          Math.max(RESEARCH_MIN_WIDTH, drag.baseLeft + drag.offsetX + drag.width),
        )
      : RESEARCH_MAX_WIDTH;
    const maxHeight = drag.hasLayout
      ? Math.max(RESEARCH_MIN_HEIGHT, window.innerHeight - (drag.baseTop + drag.offsetY))
      : undefined;
    setSize({
      width: drag.edge.includes("w")
        ? Math.min(maxWidth, Math.max(RESEARCH_MIN_WIDTH, drag.width - dx))
        : drag.width,
      ...(drag.edge.includes("s")
        ? {
            height:
              maxHeight === undefined
                ? Math.max(RESEARCH_MIN_HEIGHT, drag.height + dy)
                : Math.min(maxHeight, Math.max(RESEARCH_MIN_HEIGHT, drag.height + dy)),
          }
        : size.height === undefined
          ? {}
          : { height: size.height }),
    });
  }

  function finishMove(event: PointerEvent<HTMLElement>): void {
    if (drag === undefined) return;
    move(event);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // See beginMove: release is best effort when pointer capture is absent.
    }
    setDrag(undefined);
    setNativeSurfaceResizeGuard(undefined);
  }

  function cancelMove(): void {
    if (drag === undefined) return;
    setDrag(undefined);
    setNativeSurfaceResizeGuard(undefined);
  }

  const movementHandlers = {
    onPointerMove: move,
    onPointerUp: finishMove,
    onPointerCancel: finishMove,
    onLostPointerCapture: cancelMove,
  };

  async function open(): Promise<void> {
    if (starting) return;
    setStarting(true);
    setMessage(undefined);
    try {
      const target = normalizeBrowserUrl(address);
      setAddress(target);
      const scope = await props.client.resolve({
        threadId: browserThreadId,
        mode:
          props.dock.sourceContext.threadKind === THREAD_ROUTE.folder
            ? THREAD_ROUTE.folder
            : THREAD_ROUTE.checkout,
      });
      const created = await props.client.create({
        threadId: browserThreadId,
        action: makeBrowserToolAction(scope, "Open a docked research browser for this thread."),
        policy: {
          profileMode: "isolated",
          // A Private page admits every site, as the thread's Browser does.
          allowedOrigins: [ANY_BROWSER_ORIGIN],
          credentialFieldProtection: true,
          maxConcurrentTabs: MAX_BROWSER_TABS_PER_CONTEXT,
          sessionTimeoutMs: 600_000,
        },
      });
      setSnapshot(created);
      if (created.context?.state !== "active") return;
      setSnapshot(
        await props.client.act({
          actionId: created.context.actionId,
          contextId: created.context.contextId,
          correlationId: created.context.correlationId,
          authority: scope.authority,
          kind: "navigate",
          target,
        }),
      );
    } catch {
      setMessage("This thread could not open a research page.");
    } finally {
      setStarting(false);
    }
  }

  const stopFallbackBrowser = useCallback((): Promise<void> => {
    if (fallbackStop.current !== undefined) return fallbackStop.current;
    const operation = props.client
      .inspectThread({ threadId: browserThreadId })
      .then(async (current) => {
        if (current.context === undefined || current.context.state !== "active") return;
        await props.client.stop({
          contextId: current.context.contextId,
          threadId: browserThreadId,
        });
      })
      .catch(() => undefined);
    fallbackStop.current = operation;
    return operation;
  }, [browserThreadId, props.client]);

  useEffect(() => {
    if (nativeSupported !== false) return;
    return () => {
      void stopFallbackBrowser();
    };
  }, [nativeSupported, stopFallbackBrowser]);

  async function close(): Promise<void> {
    if (context === undefined) {
      if (nativeSupported === false) await stopFallbackBrowser();
      return;
    }
    try {
      setSnapshot(
        await props.client.stop({
          contextId: context.contextId,
          threadId: browserThreadId,
        }),
      );
    } catch {
      setMessage("This research page could not be closed.");
    }
  }

  async function command(kind: "back" | "forward" | "reload" | "stop"): Promise<void> {
    if (context === undefined || props.hostBridge?.commandBrowserSurface === undefined) return;
    await props.hostBridge
      .commandBrowserSurface({ contextId: String(context.contextId), threadId, command: kind })
      .catch(() => setMessage("The page did not answer."));
  }

  async function tabCommand(kind: "open" | "select" | "close", tabId?: string): Promise<void> {
    const send = props.hostBridge?.tabBrowserSurface;
    if (context === undefined || send === undefined) return;
    try {
      surface.adopt(
        await send({
          contextId: String(context.contextId),
          threadId,
          command: kind === "open" ? { kind } : { kind, tabId: tabId ?? "" },
        }),
      );
    } catch {
      setMessage("That tab is no longer open.");
    }
  }

  if (props.dock.collapsed) {
    return (
      <aside
        aria-label="Research browser"
        className="zen-research zen-research--collapsed"
        style={{ transform: `translate(${dragOffset.x}px, ${dragOffset.y}px)` }}
        {...movementHandlers}
      >
        <OctantButton
          aria-label="Expand research browser"
          onClick={() => props.onCollapse(false)}
          type="button"
          variant="secondary"
        >
          <ChevronRight aria-hidden="true" size={16} />
        </OctantButton>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Research browser"
      className="zen-research"
      data-interacting={
        drag === undefined ? undefined : drag.edge === undefined ? "move" : "resize"
      }
      ref={rootRef}
      style={{
        width: size.width,
        ...(size.height === undefined ? {} : { height: size.height }),
        transform: `translate(${dragOffset.x}px, ${dragOffset.y}px)`,
      }}
      {...movementHandlers}
    >
      <span
        aria-hidden="true"
        className="zen-research__resize zen-research__resize--w"
        onPointerDown={(event) => beginResize(event, "w")}
      />
      <span
        aria-hidden="true"
        className="zen-research__resize zen-research__resize--s"
        onPointerDown={(event) => beginResize(event, "s")}
      />
      <span
        aria-hidden="true"
        className="zen-research__resize zen-research__resize--sw"
        onPointerDown={(event) => beginResize(event, "sw")}
      />
      <header className="zen-research__header zen-el-head" onPointerDown={beginMove}>
        <Globe aria-hidden="true" className="zen-el-icon" size={16} />
        <span className="zen-el-title">
          {props.threadTitle === undefined ? "Browser" : `Browser · ${props.threadTitle}`}
        </span>
        <OctantButton
          size="icon"
          aria-label="Collapse research browser"
          onClick={() => props.onCollapse(true)}
          type="button"
          variant="ghost"
        >
          <ChevronRight aria-hidden="true" size={16} />
        </OctantButton>
        <OctantButton
          size="icon"
          aria-label="Undock research browser"
          onClick={() => {
            void close();
            props.onUndock();
          }}
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </header>
      {nativeSupported === undefined ? (
        <p className="zen-research__notice" role="status">
          Preparing the research browser…
        </p>
      ) : nativeSupported === false ? (
        <div className="zen-research__web-browser">
          <BrowserWorkspace
            client={props.client}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
            tab={browserTab}
            {...(props.windowCapability === undefined
              ? {}
              : { windowCapability: props.windowCapability })}
          />
        </div>
      ) : !active ? (
        <div className="zen-research__empty">
          <ShieldCheck aria-hidden="true" size={16} />
          <p>The page belongs to this thread and is shared with its agent.</p>
          <OctantInput
            aria-label="Research address"
            onChange={(event) => setAddress(event.target.value)}
            spellCheck={false}
            type="text"
            value={address}
          />
          <OctantButton disabled={starting} onClick={() => void open()} type="button">
            {starting ? "Opening…" : "Open page"}
          </OctantButton>
        </div>
      ) : (
        <>
          <div
            aria-label="Research tabs"
            className="zen-research__rail"
            onKeyDown={moveWithinTabList}
            role="tablist"
          >
            {(tabs.length === 0
              ? [
                  {
                    tabId: state?.activeTabId ?? "",
                    url: state?.url ?? "",
                    title: state?.title ?? "",
                  },
                ]
              : tabs
            ).map((tab) => (
              <span className="zen-research__tab" key={tab.tabId} role="presentation">
                <OctantButton
                  aria-selected={tab.tabId === state?.activeTabId}
                  tabIndex={
                    tab.tabId ===
                    (tabs.some((entry) => entry.tabId === state?.activeTabId)
                      ? state?.activeTabId
                      : (tabs[0]?.tabId ?? state?.activeTabId))
                      ? 0
                      : -1
                  }
                  onClick={() => void tabCommand("select", tab.tabId)}
                  role="tab"
                  title={tab.url}
                  type="button"
                  variant="ghost"
                >
                  <PageFavicon
                    fallback={<Globe aria-hidden="true" size={16} />}
                    muted={railIcons?.sleeping === true}
                    src={railIcons?.icons.get(tab.tabId)}
                  />
                  {tab.title === "" ? "New tab" : tab.title}
                </OctantButton>
                {tabs.length > 1 ? (
                  <OctantButton
                    size="icon"
                    aria-label={`Close ${tab.title === "" ? "new tab" : tab.title}`}
                    onClick={() => void tabCommand("close", tab.tabId)}
                    type="button"
                    variant="ghost"
                  >
                    <X aria-hidden="true" size={12} />
                  </OctantButton>
                ) : null}
              </span>
            ))}
            {canOpenTab ? (
              <OctantButton
                size="icon"
                aria-label="Open a new research tab"
                onClick={() => void tabCommand("open")}
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden="true" size={16} />
              </OctantButton>
            ) : null}
          </div>
          <div className="zen-research__chrome">
            <OctantButton
              size="icon"
              aria-label="Back"
              disabled={state?.canGoBack !== true}
              onClick={() => void command("back")}
              type="button"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" size={16} />
            </OctantButton>
            <OctantButton
              size="icon"
              aria-label="Forward"
              disabled={state?.canGoForward !== true}
              onClick={() => void command("forward")}
              type="button"
              variant="ghost"
            >
              <ArrowRight aria-hidden="true" size={16} />
            </OctantButton>
            <OctantButton
              size="icon"
              aria-label={state?.loading === true ? "Stop loading" : "Reload"}
              onClick={() => void command(state?.loading === true ? "stop" : "reload")}
              type="button"
              variant="ghost"
            >
              {state?.loading === true ? (
                <LoaderCircle aria-hidden="true" size={16} />
              ) : (
                <RotateCw aria-hidden="true" size={16} />
              )}
            </OctantButton>
            <span className="zen-research__address" title={state?.url}>
              {state?.url ?? address}
            </span>
          </div>
          <div aria-label="Research page" className="zen-research__page" ref={surface.mount}>
            {surface.embedded}
            {surface.failed ? (
              <OctantAlert className="zen-research__notice" onRetry={surface.retry} tone="danger">
                <p>The page could not attach to the dock.</p>
              </OctantAlert>
            ) : null}
          </div>
        </>
      )}
      {message === undefined ? null : (
        <OctantAlert className="zen-research__notice" tone="warning">
          {message}
        </OctantAlert>
      )}
      {drag === undefined ? null : <ResizeDragShield axis={drag.edge === "s" ? "row" : "column"} />}
    </aside>
  );
}
