import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { PaneId } from "@octant/contracts/shell";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  WorkspaceSurfaceDragController as PointerDragController,
  type WorkspaceSurfaceDragSnapshot,
} from "./workspaceTabDragController";
import {
  resolveSidebarComposerDrop,
  resolveWorkspaceSurfaceDropDestination,
  type WorkspaceDragPaneGeometry,
  type WorkspaceSurfaceDragSource,
  type WorkspaceSurfaceDropDestination,
} from "./workspaceTabDragGeometry";
import {
  measureComposerThreadDropZones,
  setActiveComposerThreadDropKey,
} from "../folderless/composerThreadDrop";
import { lightSidebarRowDropZone, type SidebarRowDropState } from "../projects/sidebarRowDrop";

export interface WorkspaceSurfaceDragState {
  readonly destination: WorkspaceSurfaceDropDestination | null;
  readonly point: { readonly x: number; readonly y: number };
  readonly source: WorkspaceSurfaceDragSource;
}

export interface WorkspaceSurfaceDragHandle {
  readonly active: WorkspaceSurfaceDragState | null;
  readonly consumeSuppressedClick: (dragKey: string) => boolean;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    source: WorkspaceSurfaceDragSource,
  ) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Attached to the workspace root; pane rects are measured under it. */
  readonly rootRef: RefObject<HTMLDivElement | null>;
}

/**
 * A sidebar thread row offered as a drag source. The shell mints the surface
 * for the row's thread, so the row itself never learns the workspace's surface
 * vocabulary.
 */
export interface SidebarThreadDragRow extends SidebarRowDropState {
  /** The row's owning route, independent of the focused pane. */
  readonly mode?: ThreadRoute;
  readonly rowId: string;
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string;
}

export interface SidebarThreadDragTargets {
  readonly beginThreadDrag: (
    event: ReactPointerEvent<HTMLElement>,
    row: SidebarThreadDragRow,
  ) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Whether the row's click follows a completed drag and must not open it. */
  readonly consumeThreadClickSuppression: (rowId: string) => boolean;
  /**
   * The row being dragged, so the sidebar can offer a Pinned or Settled
   * target it has no group for yet. `null` while nothing is dragged.
   */
  readonly draggingRow: SidebarThreadDragRow | null;
  /**
   * Files from the computer dropped on a row: they go to that thread's
   * composer once it is open, through its own attach path. The row opens the
   * thread itself, the way its click does.
   */
  readonly offerFiles: (threadId: string, files: ReadonlyArray<File>, mode?: ThreadRoute) => void;
}

/**
 * Reaches sidebar rows without threading drag props through every list layer.
 * `null` where no workspace accepts drops (tests rendering rows alone).
 */
export const SidebarThreadDragContext = createContext<SidebarThreadDragTargets | null>(null);

export function useWorkspaceSurfaceDrag(options: {
  readonly focusedPaneId?: PaneId;
  readonly onDrop: (
    source: WorkspaceSurfaceDragSource,
    destination: WorkspaceSurfaceDropDestination,
  ) => void;
  /** A sidebar row over the sidebar itself; asked after composers, before panes. */
  readonly resolveSidebarDrop?: (
    point: { readonly x: number; readonly y: number },
    source: WorkspaceSurfaceDragSource,
  ) => WorkspaceSurfaceDropDestination | null;
}): WorkspaceSurfaceDragHandle {
  const [active, setActive] = useState<WorkspaceSurfaceDragState | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const captured = useRef<{ readonly element: HTMLElement; readonly pointerId: number } | null>(
    null,
  );
  const onDrop = useRef(options.onDrop);
  const resolveDestination = useRef(
    (_point: { readonly x: number; readonly y: number }, _source: WorkspaceSurfaceDragSource) =>
      null as WorkspaceSurfaceDropDestination | null,
  );
  onDrop.current = options.onDrop;
  resolveDestination.current = (point, source) => {
    const composer = resolveSidebarComposerDrop({
      point,
      source,
      composerZones: measureComposerThreadDropZones().map((zone) => ({
        key: zone.key,
        rect: toRect(zone.rect),
      })),
    });
    if (composer !== null) return composer;
    const sidebar = options.resolveSidebarDrop?.(point, source) ?? null;
    if (sidebar !== null) return sidebar;
    const root = rootRef.current;
    if (root === null) return null;
    return resolveWorkspaceSurfaceDropDestination({
      point,
      workspaceRect: toRect(root.getBoundingClientRect()),
      panes: measurePanes(root),
      source,
      ...(options.focusedPaneId === undefined ? {} : { focusedPaneId: options.focusedPaneId }),
    });
  };
  const controller = useRef<PointerDragController | null>(null);
  if (controller.current === null) {
    controller.current = new PointerDragController({
      onDrop: (source, destination) => onDrop.current(source, destination),
      resolveDestination: (point, source) => resolveDestination.current(point, source),
      onSnapshotChange: (snapshot) => {
        const next = activeSnapshot(snapshot);
        setActive(next);
        setActiveComposerThreadDropKey(
          next?.destination?.kind === "composer" ? next.destination.composerKey : undefined,
        );
        lightSidebarRowDropZone(
          next?.destination?.kind === "sidebar" ? next.destination.zone : undefined,
        );
      },
    });
  }

  const disarmReleaseSuppressionRef = useRef<(() => void) | null>(null);

  const disarmReleaseSuppression = useCallback(() => {
    disarmReleaseSuppressionRef.current?.();
    disarmReleaseSuppressionRef.current = null;
  }, []);

  const cancel = useCallback(
    (cancelOptions?: { readonly suppressReleaseClick?: boolean }) => {
      disarmReleaseSuppression();
      releaseCapture(captured.current);
      captured.current = null;
      const wasDragging = controller.current?.getSnapshot().phase === "dragging";
      const suppressReleaseClick = cancelOptions?.suppressReleaseClick === true && wasDragging;
      controller.current?.cancel({ suppressReleaseClick });
      if (!suppressReleaseClick) return;
      // Escape or blur cancels our drag while the mouse button may still be
      // held: suppress a click emitted by releasing that press, then disarm
      // after the release tick (or immediately on a fresh press) so the next
      // real click is never swallowed.
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        window.removeEventListener("pointerup", onRelease, true);
        window.removeEventListener("pointerdown", onNextPress, true);
        if (disarmReleaseSuppressionRef.current === cleanup) {
          disarmReleaseSuppressionRef.current = null;
        }
        controller.current?.clearClickSuppression();
      };
      const onRelease = () => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(cleanup, 0);
      };
      const onNextPress = () => cleanup();
      disarmReleaseSuppressionRef.current = cleanup;
      window.addEventListener("pointerup", onRelease, true);
      window.addEventListener("pointerdown", onNextPress, true);
    },
    [disarmReleaseSuppression],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || controller.current?.getSnapshot().phase === "idle") return;
      event.preventDefault();
      event.stopPropagation();
      cancel({ suppressReleaseClick: true });
    };
    const onBlur = () => cancel({ suppressReleaseClick: true });
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
      cancel();
    };
  }, [cancel]);

  // One handle per drag state: every handler reads the controller through a
  // ref, so the sidebar rows and panes holding the handle keep it across
  // renders instead of re-rendering for a new object each time.
  return useMemo<WorkspaceSurfaceDragHandle>(
    () => ({
      active,
      consumeSuppressedClick: (dragKey) =>
        controller.current?.consumeClickSuppression(dragKey) ?? false,
      onPointerDown(event, source) {
        if (event.button !== 0) return;
        disarmReleaseSuppression();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        captured.current = { element: event.currentTarget, pointerId: event.pointerId };
        controller.current?.start(event.pointerId, source, { x: event.clientX, y: event.clientY });
      },
      onPointerMove(event) {
        controller.current?.move(event.pointerId, { x: event.clientX, y: event.clientY });
      },
      onPointerUp(event) {
        controller.current?.drop(event.pointerId, { x: event.clientX, y: event.clientY });
        releaseCapture(captured.current);
        captured.current = null;
      },
      onPointerCancel: () => cancel(),
      rootRef,
    }),
    [active, cancel, disarmReleaseSuppression],
  );
}

function activeSnapshot(snapshot: WorkspaceSurfaceDragSnapshot): WorkspaceSurfaceDragState | null {
  return snapshot.phase === "dragging"
    ? { destination: snapshot.destination, point: snapshot.point, source: snapshot.source }
    : null;
}

function measurePanes(root: HTMLElement): Array<WorkspaceDragPaneGeometry> {
  return [...root.querySelectorAll<HTMLElement>("[data-workspace-pane-id]")].flatMap((pane) => {
    const paneId = pane.dataset.workspacePaneId as PaneId | undefined;
    if (paneId === undefined) return [];
    return [
      {
        paneId,
        rect: toRect(pane.getBoundingClientRect()),
        canSplit: pane.dataset.workspaceCanSplit !== "false",
      },
    ];
  });
}

function releaseCapture(
  capture: { readonly element: HTMLElement; readonly pointerId: number } | null,
) {
  if (capture?.element.hasPointerCapture?.(capture.pointerId)) {
    capture.element.releasePointerCapture(capture.pointerId);
  }
}

function toRect(rect: Pick<DOMRect, "height" | "left" | "top" | "width">) {
  return { height: rect.height, left: rect.left, top: rect.top, width: rect.width };
}
