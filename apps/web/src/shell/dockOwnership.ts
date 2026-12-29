import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { useSyncExternalStore } from "react";
import { documentIsVisible } from "../polling/documentVisibility";
import {
  isDockToolLaunchable,
  isDockToolStillOpenable,
  type DockToolCapabilities,
} from "./dockToolAvailability";
import {
  MULTI_INSTANCE_DOCK_SURFACES,
  RIGHT_UTILITY_DOCK_SURFACES,
  resolveRightUtilityDockSurface,
  type RightUtilityDockConnectionState,
  type RightUtilityDockResolution,
  type RightUtilityDockSurfaceDescriptor,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";
import { environmentApart } from "./dockEnvironmentCard";
import {
  removeUtilityTabs,
  retainAvailableUtilityTabs,
  shownPagePair,
  shownUtilityTabIds,
  threadUtilityDockState,
  withoutSplit,
  type ThreadUtilityDockKey,
  type ThreadUtilityDockState,
  type ThreadUtilityDockStates,
} from "./rightUtilityDockSelection";

const BOTTOM_PANEL_SURFACE_ORDER: ReadonlyArray<RightUtilityDockSurfaceId> = [
  "review",
  "terminal",
  "browser",
  "files",
  "side-chat",
];

function subscribeDocumentVisibility(onChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** Reactive wrapper over `document.visibilityState !== "hidden"`. */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribeDocumentVisibility, documentIsVisible, () => true);
}

export interface DockThreadOwner {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly checkoutId?: ThreadWithCheckout["checkoutId"];
}

export interface DockOwnerResolution {
  readonly thread: DockThreadOwner | undefined;
  readonly hostId: string | undefined;
  readonly isLocalHost: boolean;
  /** Distinct in-memory capability identity including host, mode and thread ID. */
  readonly subjectKey: string | undefined;
  readonly ownerKind: "thread" | "project-pull-request" | "none";
  /** Disconnected hosts or non-local threads cannot claim local host tools. */
  readonly connectionState: RightUtilityDockConnectionState;
}

export interface ResolveDockOwnerInput {
  readonly activeMode: ThreadRoute;
  readonly activePaneSurface: WorkspaceTab | undefined;
  readonly dockThreadId: string | undefined;
  readonly dockCheckoutId: ThreadWithCheckout["checkoutId"] | undefined;
  readonly projectPullRequestReviewOpen: boolean;
  readonly baseConnectionState: RightUtilityDockConnectionState;
}

/**
 * Resolves the single authoritative owner for side-panel and bottom-panel tools.
 * Includes the surface's host identity so colliding thread IDs across distinct
 * computers never share capability state or expose another computer's tools.
 */
export function resolveDockOwner(input: ResolveDockOwnerInput): DockOwnerResolution {
  const thread: DockThreadOwner | undefined =
    input.dockThreadId === undefined
      ? undefined
      : {
          mode: input.activeMode,
          threadId: input.dockThreadId,
          ...(input.dockCheckoutId === undefined ? {} : { checkoutId: input.dockCheckoutId }),
        };

  const surfaceMatchesThread =
    thread !== undefined &&
    input.activePaneSurface !== undefined &&
    "threadId" in input.activePaneSurface &&
    String(input.activePaneSurface.threadId) === thread.threadId;

  const hostId = surfaceMatchesThread
    ? "hostId" in input.activePaneSurface && input.activePaneSurface.hostId !== undefined
      ? String(input.activePaneSurface.hostId)
      : String(LOCAL_HOST_ID)
    : undefined;

  const isLocalHost = hostId === String(LOCAL_HOST_ID);
  const isRemoteHost = hostId !== undefined && !isLocalHost;
  const subjectKey =
    thread === undefined
      ? undefined
      : `${hostId ?? String(LOCAL_HOST_ID)}:${thread.mode}:${thread.threadId}`;

  const ownerKind: DockOwnerResolution["ownerKind"] =
    thread !== undefined
      ? "thread"
      : input.projectPullRequestReviewOpen
        ? "project-pull-request"
        : "none";

  // A remote/paired thread surface in a local pane has no local checkout/files
  // ownership; treat it as disconnected for local host-backed dock surfaces.
  // Content tabs (subagent, file, canvas) on a local thread pane carry no
  // `threadId` on the tab surface itself and remain local/connected.
  const connectionState: RightUtilityDockConnectionState =
    input.baseConnectionState === "disconnected" || isRemoteHost ? "disconnected" : "connected";

  return {
    thread,
    hostId,
    isLocalHost,
    subjectKey,
    ownerKind,
    connectionState,
  };
}

/**
 * Resolves the authoritative dock owner for a specific pane surface (including
 * remote host identity and subagent `parentThreadId` surfaces) through the same
 * `resolveDockOwner` rule used for live panel presentation.
 */
export function resolvePaneDockOwner(input: {
  readonly mode: ThreadRoute;
  readonly surface: WorkspaceTab | undefined;
  readonly baseConnectionState: RightUtilityDockConnectionState;
}): DockOwnerResolution {
  const dockThreadId =
    input.surface === undefined
      ? undefined
      : "threadId" in input.surface && input.surface.threadId !== undefined
        ? String(input.surface.threadId)
        : input.surface.kind === "agent-run" && input.surface.mode === input.mode
          ? String(input.surface.parentThreadId)
          : undefined;
  return resolveDockOwner({
    activeMode: input.mode,
    activePaneSurface: input.surface,
    dockThreadId,
    dockCheckoutId: undefined,
    projectPullRequestReviewOpen: false,
    baseConnectionState: input.baseConnectionState,
  });
}

/**
 * Validates that a queued pane-local launch still targets the same owner
 * (host, mode and thread or subagent parent thread) once focus lands.
 */
export function matchesQueuedPaneDockOwner(
  expectedOwnerKey: string | undefined,
  currentOwner: Pick<DockOwnerResolution, "subjectKey">,
): boolean {
  return expectedOwnerKey === undefined || currentOwner.subjectKey === expectedOwnerKey;
}

export interface DeriveDockPanelPresentationInput {
  readonly activeMode: ThreadRoute;
  readonly dockThreadId: string | undefined;
  readonly dockThreadKey: ThreadUtilityDockKey | undefined;
  readonly projectPullRequestReviewOpen: boolean;
  readonly connectionState: RightUtilityDockConnectionState;
  readonly dockToolCapabilities: DockToolCapabilities;
  readonly dockState: ThreadUtilityDockState;
  readonly bottomPanelStatesByThread: ThreadUtilityDockStates;
  readonly bottomPanelPresentationOpen: boolean;
  readonly fallbackBottomPanelState: ThreadUtilityDockState;
  readonly showDeveloperTools: boolean;
  readonly showGitTools: boolean;
  readonly isNarrow: boolean;
  readonly pageOpen: boolean;
  readonly settingsOpen: boolean;
  readonly threadsCovered: boolean;
  readonly windowVisible: boolean;
}

export interface DockPanelPresentation {
  readonly activeBottomSurface: RightUtilityDockSurfaceDescriptor | undefined;
  readonly activeBottomTab: ThreadUtilityDockState["tabs"][number] | undefined;
  readonly bottomHeldSurfaces: ReadonlyArray<RightUtilityDockSurfaceId>;
  readonly dockToolSurfaces: ReadonlyArray<{
    readonly id: RightUtilityDockSurfaceId;
    readonly label: string;
  }>;
  readonly bottomPanelAvailable: boolean;
  readonly bottomPanelOpen: boolean;
  readonly bottomPanelDrawn: boolean;
  readonly bottomPanelPresentedOpen: boolean;
  readonly bottomPanelSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly bottomPanelTabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly defaultBottomSurface: RightUtilityDockSurfaceDescriptor | undefined;
  readonly displayDockState: (stored: ThreadUtilityDockState) => ThreadUtilityDockState;
  readonly displayedDockState: ThreadUtilityDockState;
  readonly dockResolution: RightUtilityDockResolution;
  readonly dockResolveSurface: (surface: unknown) => RightUtilityDockResolution;
  readonly dockShownTabs: ReadonlyArray<ThreadUtilityDockState["tabs"][number]>;
  readonly dockSurface: RightUtilityDockSurfaceId | undefined;
  readonly dockTileColumns: 1 | 2;
  readonly launchableBottomPanelSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly launchableDockSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly renderedBottomPanelState: ThreadUtilityDockState;
  readonly retainedBottomPanelState: ThreadUtilityDockState;
  /** True while covering pages, Settings, Zen, Usage or a hidden window pause optional reads. */
  readonly optionalReadsPaused: boolean;
}

/**
 * Single derivation for side-panel and bottom-panel ownership, held tools,
 * visible tabs, split columns and optional-read suspension.
 */
export function deriveDockPanelPresentation(
  input: DeriveDockPanelPresentationInput,
): DockPanelPresentation {
  const {
    activeMode,
    dockThreadId,
    dockThreadKey,
    projectPullRequestReviewOpen,
    connectionState,
    dockToolCapabilities,
    dockState,
    bottomPanelStatesByThread,
    bottomPanelPresentationOpen,
    fallbackBottomPanelState,
    showDeveloperTools,
    showGitTools,
    isNarrow,
    pageOpen,
    settingsOpen,
    threadsCovered,
    windowVisible,
  } = input;

  // Visibility affects suggestions only. Leave open tabs and their sessions alone.
  const offerTool = (id: RightUtilityDockSurfaceId) => {
    if (id === "review" || id === "pull-requests") return showGitTools;
    if (id === "tests" || id === "debug" || id === "ios-simulator" || id === "android-emulator")
      return showDeveloperTools;
    return true;
  };

  const resolveDockSurface = (surface: unknown): RightUtilityDockResolution =>
    resolveRightUtilityDockSurface({
      activeMode,
      ...(dockThreadId === undefined ? {} : { activeThreadId: dockThreadId }),
      ...(projectPullRequestReviewOpen ? { projectPullRequestReviewOpen: true } : {}),
      connectionState,
      presentationAvailability: "available",
      savedSurface: surface,
    });

  const openableDockSurfaces = new Set(
    RIGHT_UTILITY_DOCK_SURFACES.filter((surface) => {
      if (resolveDockSurface(surface.id).kind !== "surface") return false;
      return isDockToolStillOpenable(surface.id, dockToolCapabilities);
    }).map((surface) => surface.id),
  );

  const bottomPanelSurfaces = BOTTOM_PANEL_SURFACE_ORDER.flatMap((surfaceId) => {
    const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === surfaceId);
    return surface !== undefined &&
      resolveDockSurface(surface.id).kind === "surface" &&
      isDockToolLaunchable(surface.id, dockToolCapabilities)
      ? [surface]
      : [];
  });

  // The panel shows one tool at a time, so a split is never drawn there even
  // if a state carrying one were handed to it.
  const bottomPanelState = withoutSplit(
    dockThreadKey === undefined
      ? fallbackBottomPanelState
      : threadUtilityDockState(bottomPanelStatesByThread, dockThreadKey),
  );
  const bottomPanelAvailableIds = new Set(bottomPanelSurfaces.map((surface) => surface.id));
  const retainedBottomPanelState = retainAvailableUtilityTabs(
    bottomPanelState,
    bottomPanelAvailableIds,
  );
  // Keep existing tabs and moves independent of which tools we suggest.
  const launchableBottomPanelSurfaces = bottomPanelSurfaces.filter((surface) =>
    offerTool(surface.id),
  );
  const defaultBottomSurface =
    launchableBottomPanelSurfaces.find((surface) => surface.id === "terminal") ??
    launchableBottomPanelSurfaces[0];
  const activeBottomTab = retainedBottomPanelState.tabs.find(
    (tab) => tab.id === retainedBottomPanelState.active,
  );
  const activeBottomSurface =
    bottomPanelSurfaces.find((surface) => surface.id === activeBottomTab?.surface) ??
    defaultBottomSurface;
  const renderedBottomPanelState =
    retainedBottomPanelState.tabs.length === 0 && activeBottomSurface !== undefined
      ? {
          tabs: [{ id: activeBottomSurface.id, surface: activeBottomSurface.id }],
          active: activeBottomSurface.id,
        }
      : retainedBottomPanelState;
  const bottomPanelTabs = renderedBottomPanelState.tabs.flatMap((tab) => {
    const surface = bottomPanelSurfaces.find((candidate) => candidate.id === tab.surface);
    return surface === undefined ? [] : [surface];
  });
  const bottomPanelAvailable =
    activeMode !== THREAD_ROUTE.text && activeBottomSurface !== undefined;

  // The panel belongs to the thread whose tab opened it. Ownership stays on
  // `bottomPanelOpen` while presentation (`bottomPanelDrawn` /
  // `bottomPanelPresentedOpen`) steps aside under a covering reader or Settings.
  const bottomPanelOpenedHere =
    dockThreadKey === undefined || bottomPanelStatesByThread.has(dockThreadKey);
  const bottomPanelOpen =
    bottomPanelPresentationOpen && bottomPanelOpenedHere && bottomPanelAvailable && !isNarrow;
  const bottomPanelDrawn = bottomPanelOpen && !pageOpen;
  const bottomPanelPresentedOpen = bottomPanelDrawn && !settingsOpen;

  // What the side panel draws of a stored state: tools the bottom panel holds
  // and tools that cannot open are left out. Tab changes are made on this
  // view, so a split always names tabs on screen.
  const displayDockState = (stored: ThreadUtilityDockState) => {
    const retained = retainAvailableUtilityTabs(stored, openableDockSurfaces);
    const held = bottomPanelOpen
      ? removeUtilityTabs(
          retained,
          new Set(renderedBottomPanelState.tabs.map((tab) => tab.surface)),
        )
      : retained;
    return environmentApart(held);
  };
  const displayedDockState = displayDockState(dockState);
  const dockSurface = displayedDockState.tabs.find(
    (tab) => tab.id === displayedDockState.active,
  )?.surface;
  const dockResolution = resolveDockSurface(dockSurface);

  // Keep both sides of an inspected split alive across the sheet breakpoint.
  const dockShownTabIds =
    isNarrow && !displayedDockState.tabs.some((tab) => tab.surface === "environment")
      ? shownUtilityTabIds(withoutSplit(displayedDockState))
      : [
          ...new Set([
            ...shownUtilityTabIds(displayedDockState),
            ...displayedDockState.tabs
              .filter((tab) => tab.surface === "environment")
              .map((tab) => tab.id),
          ]),
        ];
  const dockShownTabs = displayedDockState.tabs.filter(
    (tab) => dockShownTabIds.includes(tab.id) && resolveDockSurface(tab.surface).kind === "surface",
  );
  const dockTileColumns: 1 | 2 =
    isNarrow || (displayedDockState.split ?? shownPagePair(displayedDockState)) === undefined
      ? 1
      : 2;

  const bottomPanelSurfaceIds = new Set(renderedBottomPanelState.tabs.map((tab) => tab.surface));
  const launchableDockSurfaces = RIGHT_UTILITY_DOCK_SURFACES.filter(
    (surface) =>
      offerTool(surface.id) &&
      resolveDockSurface(surface.id).kind === "surface" &&
      isDockToolLaunchable(surface.id, dockToolCapabilities) &&
      (MULTI_INSTANCE_DOCK_SURFACES.has(surface.id) ||
        !bottomPanelOpen ||
        !bottomPanelSurfaceIds.has(surface.id)),
  );
  const bottomHeldSurfaces = bottomPanelOpen ? [...bottomPanelSurfaceIds] : [];
  const dockToolSurfaces = RIGHT_UTILITY_DOCK_SURFACES.filter(
    (surface) =>
      offerTool(surface.id) &&
      surface.id !== "pull-request" &&
      resolveDockSurface(surface.id).kind === "surface" &&
      (isDockToolLaunchable(surface.id, dockToolCapabilities) ||
        displayedDockState.tabs.some((tab) => tab.surface === surface.id) ||
        bottomHeldSurfaces.includes(surface.id)),
  ).map((surface) => ({ id: surface.id, label: surface.label }));

  const optionalReadsPaused = threadsCovered || !windowVisible;

  return {
    activeBottomSurface,
    activeBottomTab,
    bottomHeldSurfaces,
    dockToolSurfaces,
    bottomPanelAvailable,
    bottomPanelOpen,
    bottomPanelDrawn,
    bottomPanelPresentedOpen,
    bottomPanelSurfaces,
    bottomPanelTabs,
    defaultBottomSurface,
    displayDockState,
    displayedDockState,
    dockResolution,
    dockResolveSurface: resolveDockSurface,
    dockShownTabs,
    dockSurface,
    dockTileColumns,
    launchableBottomPanelSurfaces,
    launchableDockSurfaces,
    renderedBottomPanelState,
    retainedBottomPanelState,
    optionalReadsPaused,
  };
}
