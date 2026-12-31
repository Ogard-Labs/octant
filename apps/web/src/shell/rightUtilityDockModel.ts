import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  MAX_CONTEXT_SIDEBAR_WIDTH,
  MIN_CONTEXT_SIDEBAR_WIDTH,
  type WorkspaceLayoutNode,
} from "@octant/contracts/shell";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";

export type RightUtilityDockSurfaceId =
  | "environment"
  | "side-chat"
  | "navigator"
  | "browser"
  | "files"
  | "document"
  | "artifacts"
  | "plan"
  | "delivery"
  | "agents"
  | "review"
  | "pull-requests"
  | "pull-request"
  | "terminal"
  | "tests"
  | "ios-simulator"
  | "android-emulator"
  | "desktop"
  | "debug"
  | "vitals"
  | "tasks"
  | "decisions";

/**
 * What a panel answers for, and therefore what makes it truthful.
 *
 * Dock tools are thread-owned. A pane holding no thread is what makes a
 * selected tool unavailable. Retired category ids (Context, Project memory,
 * Thread tools) stay decodeable in persisted settings and resolve to a closed
 * dock rather than a panel the dock no longer hosts.
 */
export type RightUtilityDockSurfaceScope = "thread";

export interface RightUtilityDockSurfaceDescriptor {
  readonly id: RightUtilityDockSurfaceId;
  readonly label: string;
  readonly modes: ReadonlyArray<ThreadRoute>;
  readonly scope: RightUtilityDockSurfaceScope;
}

export interface RightUtilityDockTabDescriptor {
  readonly id: string;
  readonly label: string;
  readonly surface: RightUtilityDockSurfaceDescriptor;
}

export type RightUtilityDockSurfaceAvailability =
  | "available"
  | "unknown"
  | "unavailable"
  | "unauthorized";

export type RightUtilityDockConnectionState = "connected" | "disconnected";

export interface RightUtilityDockResolutionInput {
  readonly activeMode: ThreadRoute;
  /**
   * The thread the active pane holds, absent when it holds something else — a
   * welcome surface, a Project overview, a utility surface. A thread-scoped
   * panel has nothing to describe without it.
   */
  readonly activeThreadId?: string;
  /**
   * The Project pull-request list is central and a row is selected. Review may
   * show that read-only detail without an active thread.
   */
  readonly projectPullRequestReviewOpen?: boolean;
  readonly connectionState: RightUtilityDockConnectionState;
  readonly presentationAvailability: RightUtilityDockSurfaceAvailability;
  readonly savedSurface: unknown;
}

export type RightUtilityDockClosedReason =
  | "disconnected"
  | "mode-invalid"
  | "no-surface"
  | "unauthorized"
  | "unavailable"
  | "unknown"
  | "unknown-surface";

export type RightUtilityDockUnavailableReason = "thread-required";

export type RightUtilityDockResolution =
  | {
      readonly kind: "surface";
      readonly surface: RightUtilityDockSurfaceDescriptor;
    }
  | {
      /**
       * The selected panel is known but the active pane gives it nothing
       * truthful to describe. This is a value rather than "closed" because the
       * user's panel selection must survive activating another pane: the dock
       * stays open and presents this state instead of the previous target's
       * content. Opening and restoring still require `kind: "surface"`, so
       * this state can only be reached from a dock that was already open.
       */
      readonly kind: "unavailable";
      readonly reason: RightUtilityDockUnavailableReason;
      readonly surface: RightUtilityDockSurfaceDescriptor;
    }
  | {
      readonly kind: "closed";
      readonly reason: RightUtilityDockClosedReason;
    };

/*
 * Direct thread-owned tools restore independently for each active thread.
 * Generic category tabs are gone: Context lives on the composer meter, Project
 * memory in Overview, and Navigator opens as its own main workspace thread by
 * default while remaining addable as a thread dock tab bound to that thread's
 * context. Plan and Delivery are still mode-valid here; presence is gated by
 * the thread's current artifact or enabled target, not by this catalog. Agents
 * is conditional: it appears when subagents exist or a composer tray row asks
 * for one. Review is the local-diff tool. Chat admits Agents, Artifacts, Tasks,
 * and Navigator so helpers and thread-scoped bots remain usable without
 * exposing workspace tools or a bottom panel.
 */
/**
 * Surfaces a reader can hold several of at once. A second browser is a second
 * page and a second terminal is a second shell, so neither is satisfied by
 * revealing the one already open — every other surface shows one thread's one
 * view of a thing and a duplicate tab would say nothing new.
 */
export const MULTI_INSTANCE_DOCK_SURFACES: ReadonlySet<string> = new Set(["browser", "terminal"]);

/**
 * The width a tool needs to be usable. At the 420px default (and at the
 * narrower widths people had dragged it to) a Browser showed a phone layout of
 * every site, a Review had no room for a diff and the tab strip had room for
 * one name; opening any tool widens a narrower tool column to this for as long
 * as one stays open. It is not saved: when it was, one Browser left every later
 * tool column half a window wide.
 */
export const WORKBENCH_DOCK_WIDTH = 640;

/**
 * Every tool has one of two size classes, and this is the one place they are
 * told apart.
 *
 * - **Flexible** tools draw a page, a diff, a device, a shell or a file tree,
 *   and use whatever room there is: they open at the workbench width and are
 *   resized between a minimum and the dock's ceiling.
 * - **Fixed** tools are panels of rows and figures (Vitals, Plan, Agents,
 *   Delivery and the rest). They always have the compact width and no resize
 *   handle, whatever opens or closes beside them. Environment is not one of them:
 *   it has a place of its own beside the thread or takes the tool column temporarily.
 */
export const FLEXIBLE_DOCK_SURFACES: ReadonlySet<string> = new Set([
  "browser",
  "terminal",
  "review",
  "pull-request",
  "artifacts",
  "document",
  "files",
  "ios-simulator",
  "android-emulator",
  "desktop",
]);

/** The width every fixed panel-like tool has. */
export const COMPACT_DOCK_WIDTH = 360;

/** The narrowest a flexible tool column is resized to. */
export const FLEXIBLE_DOCK_MIN_WIDTH = 480;

/**
 * Whether the tool column is fixed: tools are open and every one is a panel.
 * A flexible tool beside a fixed one gives the column the flexible rules.
 * Environment is a card of its own and does not count.
 */
export function dockColumnIsFixed(tabSurfaces: ReadonlyArray<string>): boolean {
  const tools = tabSurfaces.filter((surface) => surface !== "environment");
  return tools.length > 0 && !tools.some((surface) => FLEXIBLE_DOCK_SURFACES.has(surface));
}

/** The smallest a flexible column may be dragged to where the window has room for it. */
export function flexibleDockMinimum(ceiling: number): number {
  return Math.min(FLEXIBLE_DOCK_MIN_WIDTH, ceiling);
}

/**
 * The width two columns of tools ask for where the window has it: each column
 * the narrowest a flexible tool is resized to. A layout with two columns widens
 * to it only where the window holds the thread's minimum beside
 * it (the stylesheet decides, since it knows the room); with less room than
 * this the two columns share what there is, down to `TILED_DOCK_MIN_WIDTH`.
 */
export const TILED_DOCK_WIDTH = 960;

/** A tool column is never drawn narrower than this beside another: tools are built for it. */
export const DOCK_COLUMN_MIN_WIDTH = 280;

/**
 * What the dock keeps of its tool room for itself: its resize handle is a 7px
 * column of its own, and a pixel goes to rounding.
 * Counted in the floor below so a place beside is never offered in a room
 * whose tile area then measures under two columns and stacks them.
 */
const DOCK_EDGE_ALLOWANCE = 8;

/**
 * The least tool room in which two columns stand side by side; under it they
 * stack and no place beside is offered. A tool reaches a second column only
 * when a person puts it there (a drop on a tile's side, or its menu), so the
 * floor is the columns' own. Asking for the whole 960px refused the drop on a
 * 1920px screen with the sidebar open, where 716px of tool
 * room holds two 358px columns, and left no way to stand a tool up as a narrow
 * column beside another.
 */
export const TILED_DOCK_MIN_WIDTH = 2 * DOCK_COLUMN_MIN_WIDTH + DOCK_EDGE_ALLOWANCE;

/** Environment as a card under the thread's header, at the default interface size. */
const ENVIRONMENT_CARD_WIDTH = 280;

/** Environment pinned as a column of the thread's pane, at the default interface size. */
const ENVIRONMENT_COLUMN_WIDTH = 320;

/** How far the card stands inside the pane's trailing edge (dock.css). */
export const ENVIRONMENT_CARD_INSET = 12;

/**
 * The card, the column, and the pane that holds a readable conversation beside
 * the wider of the two, so pinning never turns on whether there is room.
 */
export function environmentWidths(fontSize: number) {
  const scale = Math.max(1, fontSize / DEFAULT_THEME_SETTINGS.typography.ui.size);
  const column = Math.ceil(ENVIRONMENT_COLUMN_WIDTH * scale);
  return {
    card: Math.ceil(ENVIRONMENT_CARD_WIDTH * scale),
    column,
    minimum: Math.ceil(480 * scale) + 12 + column,
  };
}

/**
 * One width for the tool columns whatever the dock is showing, so a click inside
 * it moves nothing. A column holding only fixed tools is the compact width, and
 * a person's dragged width never changes it. Otherwise any open tool holds the
 * workbench width at least, even while another tab is in front, and it is worked out from the
 * open tabs so a tab restored after a restart gets it too. Environment is a
 * card of its own and never asks for tool width.
 */
export function resolveDockPresentationWidth(input: {
  readonly storedWidth: number;
  /** The person sized the dock since a tool last opened, so it stays as they left it. */
  readonly widthChosen: boolean;
  readonly tabSurfaces: ReadonlyArray<string>;
}): number {
  if (dockColumnIsFixed(input.tabSurfaces)) return COMPACT_DOCK_WIDTH;
  if (input.widthChosen) return Math.max(input.storedWidth, FLEXIBLE_DOCK_MIN_WIDTH);
  const holdsTool = input.tabSurfaces.some((surface) => surface !== "environment");
  return Math.max(input.storedWidth, holdsTool ? WORKBENCH_DOCK_WIDTH : 0);
}

/**
 * The width two columns of tools ask for where the window has the room for it:
 * the side-by-side width until the person sizes the dock, then the width they
 * dragged to, down to the two columns' floor. Where the room is missing the
 * tool columns keep `resolveDockPresentationWidth` and stack, so a second
 * column never takes width from the thread or moves Environment. A dragged
 * width under 960px used to be raised back to 960px, so with two columns the
 * handle moved and nothing followed: the thread could not be given room back
 * without closing a column.
 */
export function resolveTwoColumnDockWidth(input: {
  readonly storedWidth: number;
  readonly widthChosen: boolean;
}): number {
  return input.widthChosen ? Math.max(input.storedWidth, TILED_DOCK_MIN_WIDTH) : TILED_DOCK_WIDTH;
}

/**
 * The most of the workspace the dock may take. Half keeps the thread readable
 * beside any tool. With only the thread's own minimum as a ceiling, a stored
 * 960px squeezed the transcript to a sliver as soon as anything opened in the
 * dock. The resize handle stops here too, so a drag never moves a stored width
 * that the screen would not show.
 */
export function dockWidthCeiling(
  workspaceWidth: number | undefined,
  options: {
    readonly tileColumns?: number;
    readonly viewportWidth?: number | undefined;
    /** What the panes of a split keep between them: `splitPrimaryMinimum`. */
    readonly primaryMinimum?: number | undefined;
  } = {},
): number {
  if (workspaceWidth === undefined) return MAX_CONTEXT_SIDEBAR_WIDTH;
  // What the thread's minimum leaves, the same for one column and two: the
  // primary minimum is the one the stylesheet's grid uses (560px from 1100px
  // up, 360px below), so the handle stops where the layout would. One column
  // also stops at half the workspace. An inspector can raise the primary minimum.
  const left =
    workspaceWidth -
    Math.max(
      options.primaryMinimum ?? 0,
      (options.viewportWidth ?? Number.POSITIVE_INFINITY) >= WIDE_VIEWPORT
        ? WIDE_PRIMARY_MIN
        : NARROW_PRIMARY_MIN,
    );
  const room = (options.tileColumns ?? 1) >= 2 ? left : Math.min(left, workspaceWidth / 2);
  return Math.min(MAX_CONTEXT_SIDEBAR_WIDTH, Math.max(MIN_CONTEXT_SIDEBAR_WIDTH, Math.floor(room)));
}

/**
 * The thread column's minimum from 1100px up, whatever stands beside it: one
 * tool, several, or two columns of them. The stylesheet mirrors it as
 * `--octant-wide-primary-min`. A smaller minimum beside two columns (440px)
 * let a second tool squeeze the thread and move Environment.
 */
export const WIDE_PRIMARY_MIN = 560;
/** The least the thread column is ever given beside the dock. */
export const NARROW_PRIMARY_MIN = 360;
const WIDE_VIEWPORT = 1100;

/**
 * The narrowest the thread box is in a workspace of this width, whatever
 * stands in the tool region. The thread header's tool row ends on this line,
 * 8px in, so nothing that opens, closes, stacks or moves beside the thread
 * moves the row: the tool region takes only the room past it. It is the
 * thread's own minimum, or what a tool region at its asked width (640px)
 * leaves where that is less. Environment has its own fit check. The stylesheet mirrors it as `--octant-thread-box-min`.
 */
export function threadBoxMinimum(
  workspaceWidth: number,
  viewportWidth: number | undefined = undefined,
): number {
  const primaryMinimum =
    (viewportWidth ?? Number.POSITIVE_INFINITY) >= WIDE_VIEWPORT
      ? WIDE_PRIMARY_MIN
      : NARROW_PRIMARY_MIN;
  // What the grid gives the thread at least: its minimum, less only where a
  // 280px tool column would not fit beside it, never under 360px.
  const threadMinimum = Math.max(
    NARROW_PRIMARY_MIN,
    Math.min(primaryMinimum, workspaceWidth - MIN_CONTEXT_SIDEBAR_WIDTH),
  );
  return Math.min(primaryMinimum, Math.max(workspaceWidth - WORKBENCH_DOCK_WIDTH, threadMinimum));
}

/** The least each pane of a split keeps beside the side panel. */
const SPLIT_PANE_MIN_WIDTH = 440;

/** The line between two panes of a split; its handle lies over their edges. */
const SPLIT_DIVIDER_WIDTH = 1;

/** How many panes stand side by side across the workspace at its widest row. */
export function sideBySidePanes(layout: WorkspaceLayoutNode): number {
  if (layout.kind === "pane") return 1;
  const first = sideBySidePanes(layout.first);
  const second = sideBySidePanes(layout.second);
  return layout.orientation === "horizontal" ? first + second : Math.max(first, second);
}

/**
 * What the panes of a split keep between them beside the side panel: 440px
 * each and their dividers, so every pane's header still holds its title and
 * its own controls. The side panel gives first, down to its own minimum. A
 * split used to share the one thread minimum: at 1800px two threads with a
 * tool open stood 409px wide each. Absent for one pane.
 */
export function splitPrimaryMinimum(layout: WorkspaceLayoutNode | undefined): number | undefined {
  if (layout === undefined) return undefined;
  const panes = sideBySidePanes(layout);
  return panes < 2 ? undefined : panes * SPLIT_PANE_MIN_WIDTH + (panes - 1) * SPLIT_DIVIDER_WIDTH;
}

export const RIGHT_UTILITY_DOCK_SURFACES = [
  {
    id: "environment",
    label: "Environment",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "side-chat",
    label: "Side Chat",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // Navigator bound to the active thread's context; establishes the dock-tab
    // seam for bots that work beside a thread.
    id: "navigator",
    label: "Navigator",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "browser",
    label: "Browser",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // In Chat, Files opens only when the person clicks a file a reply cited;
    // the generic tool launcher never offers an empty Files tab there.
    id: "files",
    label: "Files",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "document",
    label: "Document",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "plan",
    label: "Plan",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "delivery",
    label: "Delivery",
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "agents",
    label: "Agents",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "review",
    label: "Review",
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "pull-requests",
    label: "Pull requests",
    // The resolved list is a checkout Project read: a folder Project has no
    // pull-request source, so offering the tool there promises a list the
    // host can never fill.
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "pull-request",
    label: "Pull request",
    // One pull request read beside whatever the window is showing; opened for
    // a specific identity rather than from the generic tool launcher.
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "terminal",
    label: "Terminal",
    // In Work the Terminal is the active folder Project's own shell: a Work
    // thread has no shell of its own.
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "tests",
    label: "Tests",
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "ios-simulator",
    label: "iOS Simulator",
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "android-emulator",
    label: "Android emulator",
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // A thread's disposable desktops for checkout and folder threads.
    id: "desktop",
    label: "Desktop",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // A checkout thread's debug sessions; the host refuses every other mode.
    id: "debug",
    label: "Run and debug",
    modes: [THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // Load on the host the thread works on; the host answers for itself.
    id: "vitals",
    label: "Vitals",
    modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // The thread's active artifact and Project artifacts in one flexible surface,
    // including Project-less thread-owned artifacts in Chat.
    id: "artifacts",
    label: "Artifacts",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    // The thread's newest task list, kept in view; opened only by the person.
    id: "tasks",
    label: "Tasks",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
  {
    id: "decisions",
    label: "Decisions",
    modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
    scope: "thread",
  },
] as const satisfies ReadonlyArray<RightUtilityDockSurfaceDescriptor>;

const descriptors: Readonly<Record<RightUtilityDockSurfaceId, RightUtilityDockSurfaceDescriptor>> =
  {
    environment: RIGHT_UTILITY_DOCK_SURFACES[0],
    "side-chat": RIGHT_UTILITY_DOCK_SURFACES[1],
    navigator: RIGHT_UTILITY_DOCK_SURFACES[2],
    browser: RIGHT_UTILITY_DOCK_SURFACES[3],
    files: RIGHT_UTILITY_DOCK_SURFACES[4],
    document: RIGHT_UTILITY_DOCK_SURFACES[5],
    plan: RIGHT_UTILITY_DOCK_SURFACES[6],
    delivery: RIGHT_UTILITY_DOCK_SURFACES[7],
    agents: RIGHT_UTILITY_DOCK_SURFACES[8],
    review: RIGHT_UTILITY_DOCK_SURFACES[9],
    "pull-requests": RIGHT_UTILITY_DOCK_SURFACES[10],
    "pull-request": RIGHT_UTILITY_DOCK_SURFACES[11],
    terminal: RIGHT_UTILITY_DOCK_SURFACES[12],
    tests: RIGHT_UTILITY_DOCK_SURFACES[13],
    "ios-simulator": RIGHT_UTILITY_DOCK_SURFACES[14],
    "android-emulator": RIGHT_UTILITY_DOCK_SURFACES[15],
    desktop: RIGHT_UTILITY_DOCK_SURFACES[16],
    debug: RIGHT_UTILITY_DOCK_SURFACES[17],
    vitals: RIGHT_UTILITY_DOCK_SURFACES[18],
    artifacts: RIGHT_UTILITY_DOCK_SURFACES[19],
    tasks: RIGHT_UTILITY_DOCK_SURFACES[20],
    decisions: RIGHT_UTILITY_DOCK_SURFACES[21],
  };

export function resolveRightUtilityDockSurface(
  input: RightUtilityDockResolutionInput,
): RightUtilityDockResolution {
  if (input.savedSurface === null || input.savedSurface === undefined) {
    return closed("no-surface");
  }
  const savedSurface = canonicalizeDockSurface(input.savedSurface);
  if (!isRightUtilityDockSurfaceId(savedSurface)) {
    return closed("unknown-surface");
  }
  if (input.connectionState !== "connected") {
    return closed("disconnected");
  }
  if (input.presentationAvailability !== "available") {
    return closed(input.presentationAvailability);
  }

  const surface = descriptors[savedSurface];
  if (!surface.modes.includes(input.activeMode)) {
    return closed("mode-invalid");
  }

  if (
    input.activeThreadId === undefined &&
    savedSurface !== "pull-request" &&
    !(input.projectPullRequestReviewOpen === true && savedSurface === "review")
  ) {
    return { kind: "unavailable", reason: "thread-required", surface };
  }
  return { kind: "surface", surface };
}

function closed(reason: RightUtilityDockClosedReason): RightUtilityDockResolution {
  return { kind: "closed", reason };
}

function isRightUtilityDockSurfaceId(value: unknown): value is RightUtilityDockSurfaceId {
  return Object.hasOwn(descriptors, String(canonicalizeDockSurface(value)));
}

/**
 * A dock that still names the retired Changes or Canvas id is asking for
 * Review or Artifacts: both were renamed or consolidated into one tool.
 */
function canonicalizeDockSurface(value: unknown): unknown {
  if (value === "changes") return "review";
  if (value === "canvas") return "artifacts";
  return value;
}
