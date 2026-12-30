import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AggregateVersion,
  CoordinatorProgressLine,
  CoordinatorWorkerChoice,
  Thread,
  ThreadBoardPullRequestSummaries,
  ThreadLinkedIssue,
  ThreadLiveStep,
  ThreadTurnProgress,
  ThreadTouchedIssues,
  ThreadUsageLimited,
} from "@octant/contracts";
import type { CodeCheckWait } from "@octant/contracts/checkout-threads";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  hasTurnStop,
  threadLimitHolds,
  type SidebarThreadStatusInput,
} from "@octant/domain/sidebar-thread-status-policy";
import type {
  SidebarDestinationCustomization,
  SidebarDestinationId,
} from "@octant/contracts/shell";

export type NavigationAvailability = "available" | "disabled" | "unavailable" | "unauthorized";

/** Thread creation has a single destination. Project rows carry their own resource bindings. */
export type SidebarNavigationDescriptorId =
  | "new-thread"
  | "agents"
  | "automations"
  | "artifact-library"
  | "image-library"
  | "plugins"
  | "inbox"
  | "todos"
  | "thread-board"
  | "pull-requests"
  | "github-issues"
  | "linear-issues"
  | "projects";

export type SidebarAppMenuDescriptorId =
  | "todos"
  | "thread-board"
  | "agents"
  | "automations"
  | "artifact-library"
  | "image-library"
  | "plugins";

export interface SidebarNavigationDescriptor {
  readonly id: SidebarNavigationDescriptorId;
  readonly label: string;
}

export interface SidebarNavigationInput {
  readonly createThread: NavigationAvailability;
  /**
   * The Inbox converges what already waits on the user — blocked and finished
   * threads, plus assigned GitHub and Linear work where those reads are
   * connected. It renders in every mode because an agent blocked in one mode
   * still needs the user who is working in another.
   */
  readonly inbox: NavigationAvailability;
  /** The person's own to-do list, read from this host; every mode shows it. Absent is unavailable. */
  readonly todos?: NavigationAvailability;
  readonly projects: NavigationAvailability;
  readonly threadBoard: NavigationAvailability;
  readonly pullRequests: NavigationAvailability;
  readonly githubIssues: NavigationAvailability;
  readonly linearIssues: NavigationAvailability;
  readonly plugins: NavigationAvailability;
  readonly automationsEnabled: boolean;
  readonly agentsCenterEnabled: boolean;
  readonly artifactLibrary: NavigationAvailability;
  /** Absent on hosts that serve no image generation. */
  readonly imageLibrary?: NavigationAvailability;
}

/** The live-turn facts a navigation row carries while its turn runs. */
export interface LiveTurnFacts {
  readonly turnStartedAt: string;
  readonly liveStep?: ThreadLiveStep;
}

/** Whether two reads of a thread's live turn say the same thing, so a poll that repeats one does not re-render. */
export function sameLiveTurn(a: LiveTurnFacts | undefined, b: LiveTurnFacts | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.turnStartedAt === b.turnStartedAt && JSON.stringify(a.liveStep) === JSON.stringify(b.liveStep)
  );
}

export interface FolderlessThreadNavigationSource {
  readonly toolsOff?: true;
  readonly executing?: boolean;
  /**
   * The agent's own approval, or a question the turn asked, waits on the
   * person; the thread is parked, not working.
   */
  readonly awaitingInput?: boolean;
  /** What the person is asked. Absent from an older host, which only reported an approval. */
  readonly awaitingKind?: "approval" | "user-input";
  /** Archiving withdraws what the thread asks, so Restore brings no question back. */
  readonly askEndsOnArchive?: true;
  /** When the running turn began and what it is doing; absent outside a live turn. */
  readonly turnStartedAt?: string | undefined;
  readonly liveStep?: ThreadLiveStep | undefined;
  /** The host's current usage-limit stop for the thread; absent from an older host. */
  readonly limited?: ThreadUsageLimited | undefined;
  /** The host says the latest turn failed; absent otherwise and from an older host. */
  readonly latestTurnFailed?: true | undefined;
  /** The attempt the row's failure or usage-limit stop belongs to. */
  readonly stopId?: string | undefined;
  readonly followUpOpen?: boolean;
  readonly lastSequence?: number;
  /**
   * The visible thread this one was forked or branched from. Absent when the
   * thread started on its own. The id is the host's thread id, not a pane or
   * navigation identity.
   */
  readonly lineageParentThreadId?: string;
  readonly projectId?: string;
  /** Provider identity carried from the host navigation projection. */
  readonly providerInstanceId?: string;
  readonly readSequence: number;
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt?: string;
  /** Completed and snoozed rest carried from the host's thread record. */
  readonly completedAt?: string | undefined;
  readonly snooze?: ThreadNavigationItem["snooze"] | undefined;
  /** The person pinned the thread to the sidebar; absent when not, and from an older host. */
  readonly pinned?: boolean | undefined;
  /** A person turned off Continue after restart for this thread. */
  readonly restartContinuationOff?: boolean | undefined;
  /** The person's choice that the host never settles this thread on its own. */
  readonly autoSettle?: "never" | undefined;
  /** Work: the thread's Wake when a message arrives switch is on. */
  readonly messageWake?: boolean | undefined;
  /** Running child subagents owned by this thread; absent when zero. */
  readonly runningSubagentCount?: number | undefined;
}

/**
 * Which provider answers for a thread, resolved from its provider instance.
 *
 * The row shows the mark rather than the model name: the model changes inside a
 * thread and reads as noise on every row, while the provider is what a reader
 * scanning the list is actually distinguishing between.
 */
export interface ThreadProviderIdentity {
  readonly displayName: string;
  readonly driverKind: string;
}

/**
 * What a thread row's status dot says, in the vocabulary the thread board
 * already uses.
 *
 * `working` is claimed only while the host projects the thread as executing —
 * the same run-state signal board reasons derive from. When that settles, the
 * row falls back to follow-up, unread, or idle.
 */
export type ThreadRowActivity = "working" | "attention" | "unread" | "idle";

/**
 * Compact checkout identity for a Code row bound to its own worktree. Absent
 * for the Project's default checkout so those rows stay quiet.
 */
export interface ThreadCheckoutChip {
  readonly checkoutKind: "existing-worktree" | "managed-worktree";
  readonly label: string;
}

export interface ThreadNavigationItem {
  /** The owning mode when rows from different lists are shown together. */
  readonly mode?: ThreadRoute;
  readonly toolsOff?: true;
  /** Preserve live state when a checkout's attention dot can also mean a follow-up. */
  readonly lifecycle?: Thread["lifecycle"];
  readonly awaitingInput?: boolean;
  /** A row read from the host's archive, which can be opened or restored and nothing else. */
  readonly archived?: true;
  /** Absent leaves the row's dot idle rather than inventing a state. */
  readonly activity?: ThreadRowActivity;
  /**
   * When the host says the running turn began, and its latest step (a tool and
   * a redacted argument, or a wait on the person). Both are absent while the
   * thread is idle and from a host that does not report them.
   */
  readonly turnStartedAt?: string;
  readonly liveStep?: ThreadLiveStep;
  /**
   * How far a Work thread's running turn is, for its coordinator's rows; a
   * total only where the agent keeps a task list.
   */
  readonly turnProgress?: ThreadTurnProgress;
  /**
   * The host says a provider usage limit holds the latest turn. The row says
   * Limited until the reset it names passes, or while the thread rests.
   */
  readonly limited?: ThreadUsageLimited;
  /**
   * The host says the latest turn failed and no retry or later turn has
   * replaced it. The row says Failed until a later turn replaces it, unless a
   * stronger state or a rest holds it.
   */
  readonly latestTurnFailed?: true;
  /**
   * Which stop the row's failure or usage-limit stop is: the folderless attempt or
   * the folder turn. A retry or a later turn that stops again names a new one,
   * so it is announced even when no read saw the thread running between them,
   * and this client announces each one once across window loads. Absent from
   * an older host.
   */
  readonly stopId?: string;
  /**
   * Between turns the thread waits on something outside it (a checkout thread's
   * pull request), since this time. Absent while it works or needs the person.
   */
  readonly waitingSince?: string;
  /** The kind of Work request currently waiting on the person, when known. */
  readonly awaitingKind?: "approval" | "user-input";
  /** Archiving withdraws what the thread asks, so Restore brings no question back. */
  readonly askEndsOnArchive?: true;
  /** Present when the host projected a Git checkout for this row. */
  readonly checkoutChip?: ThreadCheckoutChip;
  readonly followUp?: boolean;
  /**
   * A dated line in a folder Project's `STATUS.md` that has passed or is near,
   * carried on the Project's newest open thread so the inbox can surface the
   * reminder. Absent on Chat and Code rows.
   */
  readonly followUpDue?: {
    readonly text: string;
    readonly date: string;
    readonly state: "overdue" | "due-soon" | "upcoming";
  };
  /**
   * The visible thread this one was forked or branched from. Absent when the
   * thread started on its own. Folder threads never carry this: they have no
   * fork provenance.
   */
  readonly lineageParentThreadId?: string;
  readonly meta?: string;
  readonly provider?: ThreadProviderIdentity;
  /** The provider instance the thread runs on, before it is resolved to a mark. */
  readonly providerInstanceId?: string;
  readonly navigationId?: string;
  readonly projectId?: string;
  /**
   * The exact linked pull requests the host joined for a Code row, from its
   * cached snapshot. Absent when there are none, when GitHub authority is
   * gone, or on Chat and Work rows: a folder thread has no authoritative link to
   * the checkout thread that carries its pull request, so it shows none rather
   * than a guess — the same closed door the Work board keeps.
   */
  readonly pullRequests?: ThreadBoardPullRequestSummaries;
  /** A Code host can accept a snooze for the current checks on a linked request. */
  readonly codeVersion?: AggregateVersion;
  readonly checkWaitSupported?: true;
  /** What the thread is waiting for, or why it came back, until the snooze is cleared. */
  readonly checkWait?: CodeCheckWait;
  /** The issues the thread's tool calls wrote to (Code only); absent when none. */
  readonly touchedIssues?: ThreadTouchedIssues;
  /** The issues the thread works on, oldest link first (Code only); absent when none. */
  readonly linkedIssues?: ReadonlyArray<ThreadLinkedIssue>;
  readonly threadId: string;
  readonly title: string;
  readonly unread?: boolean;
  /** Whether the user pinned this thread to the top of the sidebar. */
  readonly pinned?: boolean;
  readonly updatedAt?: string;
  /** When the person completed the thread. Absent while it is in play. */
  readonly completedAt?: string;
  /**
   * A legacy Done mark on a checkout thread.
   * Reopen clears it. Absent on Chat and Work rows.
   */
  readonly markedDone?: boolean;
  /**
   * A person marked this folder thread Done. Reopen clears it, so an Undo of a
   * reopen marks it Done again. Absent on Chat and Code rows.
   */
  readonly workDone?: boolean;
  /** The recorded snooze can outlast its wake time. Use the shelf for current actions. */
  readonly snooze?: {
    readonly until: string;
    readonly checkWaitGeneration?: string | undefined;
    readonly at: string;
    readonly lastActivityAt?: string | undefined;
    readonly duringTurn?: boolean | undefined;
  };
  /** Where the sidebar files the row now. Absent means the active list. */
  readonly shelf?: "snoozed" | "completed";
  /**
   * The snooze ended — its time passed, or the thread needed the person —
   * but the record still carries it. The row says so until the thread is
   * opened, because it reappears where it was rather than at the top.
   */
  readonly woke?: boolean;
  /** Compact time or condition for a snoozed row to wake. */
  readonly wakeLabel?: string;
  /**
   * Code and Work: the thread is a coordinator
   * (docs/design/coordinator-threads.md). Absent on Chat rows.
   */
  readonly coordinator?: boolean;
  /** Code and Work: the lasting conversation owned by its Project. */
  readonly projectConversation?: boolean;
  /**
   * Whether a permanent Project conversation has recorded activity, reports,
   * workers, or an explicit pin. False keeps untouched conversations out of
   * Activity while still allowing the Projects view shortcut.
   */
  readonly projectConversationUsed?: boolean;
  /**
   * True only for a read-only Projects-view shortcut row synthesized when an
   * eligible Project has no created permanent conversation thread yet.
   * Rendering it never creates a thread and it never takes ownership of workers.
   */
  readonly projectConversationShortcut?: true;
  /**
   * Recorded Project IDs in a named coordinator's scope when it spans multiple
   * Projects (or includes extra approved folders inside one Project).
   */
  readonly coordinatorScopeProjectIds?: ReadonlyArray<string>;
  /**
   * Optional extra approved folder names in a named coordinator's scope.
   * Extra folders within one Project keep the coordinator in that Project.
   */
  readonly coordinatorScopeFolders?: ReadonlyArray<string>;
  /**
   * Code only: the coordinator is its Project's designated planner, whose
   * role follows the designation rather than Make coordinator.
   */
  readonly planner?: boolean;
  /** Code and Work: the coordinator that started this worker. */
  readonly coordinatorThreadId?: string;
  /**
   * Optional mode of the owning coordinator when a worker is coordinated across
   * modes. Defaults to this thread's own `mode` so raw IDs in different modes
   * never collide across combined lists.
   */
  readonly coordinatorMode?: ThreadRoute;
  /** The worker's coordinator's title, when that coordinator is still listed. */
  readonly coordinatorTitle?: string;
  /**
   * Code only: the coordinator a person put this thread under. It is the
   * person's own thread, so it keeps its place in every list; only who started
   * a thread nests it under a coordinator.
   */
  readonly directorThreadId?: string;
  /** That coordinator's title, when it is still listed. */
  readonly directorTitle?: string;
  /** Code only: the person let the thread and that coordinator wake each other. */
  readonly directionWake?: boolean;
  /** Code only: an ordinary thread with a coordinator in its Project, so Coordinate is offered. */
  readonly coordinatable?: boolean;
  /** Code only: a coordinator at work, so a thread of its Project can be put under it. */
  readonly takesThreads?: boolean;
  /**
   * Internal sidebar hint for an unlisted attention worker: names the Project
   * whose `hiddenProjectWorkers` bucket counted this worker (permanent Project
   * conversation owner), or `null` when owned by a named coordinator that is
   * not tallied in `hiddenProjectWorkers`.
   */
  readonly hiddenWorkerOwnerProjectId?: string | null;
  /**
   * On a coordinator: how many of its workers the sidebar leaves out (Show
   * workers is off for the worker's destination Project) and how they stand,
   * so the row still says "N working · N needs you" and no request is hidden.
   */
  readonly hiddenWorkers?: { readonly working: number; readonly attention: number };
  /**
   * On a coordinator: total active non-settled worker counts across both listed
   * and hidden workers, counted once per worker for flat Activity summaries.
   */
  readonly workerCounts?: { readonly working: number; readonly attention: number };
  /** Host-derived concise progress line on a coordinator or Project conversation. */
  readonly coordinatorProgress?: CoordinatorProgressLine;
  /** Code and Work: the model the thread runs, by id; a worker's row shows it. */
  readonly modelId?: string;
  /** Code only: how the host chose a worker's model from the roles. */
  readonly coordinatorChoice?: CoordinatorWorkerChoice;
  /** When the thread was created; places a worker's card in its coordinator's transcript. */
  readonly createdAt?: string;
  /** Code and Work: the Wake when a message arrives switch is on. */
  readonly messageWake?: boolean;
  /** Code and Work: a person turned off this worker's Wake for coordinator. */
  readonly coordinatorWakeOff?: boolean;
  /** A person turned off Continue after restart for this thread. */
  readonly restartContinuationOff?: boolean;
  /** The person's choice that the host never settles this thread on its own. */
  readonly autoSettle?: "never";
  /** Running terminals owned by this thread (Code); absent when zero. */
  readonly runningTerminalCount?: number;
  /** Running child subagents owned by this thread; absent when zero. */
  readonly runningSubagentCount?: number;
}

/** The same activity precedence applies in the Project tree and Activity view. */
export function threadRowActivity(thread: ThreadNavigationItem): ThreadRowActivity {
  const activity =
    thread.activity ??
    (thread.followUp === true ? "attention" : thread.unread === true ? "unread" : "idle");
  // Code supplies the activity directly. Chat and Work can supply only the read cursor.
  return activity === "unread" && hasTurnStop(thread) ? "idle" : activity;
}

/**
 * The status facts behind the states a row already renders.
 *
 * The row's mark and the Project heading above it both read these, so a folded
 * Project cannot report a state the rows inside it would contradict once the
 * reader opens it.
 */
export function sidebarThreadStatusInput(row: {
  readonly activity: ThreadRowActivity;
  readonly unread: boolean;
  readonly woke: boolean;
  readonly limited?: ThreadUsageLimited | undefined;
  readonly shelf?: ThreadNavigationItem["shelf"] | undefined;
  readonly now?: number | undefined;
  readonly waitingSince?: string | undefined;
  /** The host's own report that the latest turn failed; never inferred. */
  readonly failed?: boolean | undefined;
}): SidebarThreadStatusInput {
  return {
    working: row.activity === "working",
    attention: row.activity === "attention",
    limited: threadLimitHolds(row, row.now ?? Date.now()),
    // A turn working or waiting on the person says more than the wait it will
    // return to.
    waiting:
      row.waitingSince !== undefined && row.activity !== "working" && row.activity !== "attention",
    // A thread that rests says where it rests instead, as Limited does.
    failed: row.failed === true && row.shelf === undefined,
    woke: row.woke,
    // The saved status called unread means Finished. The read cursor is independent.
    unread: row.unread && !hasTurnStop({ latestTurnFailed: row.failed, limited: row.limited }),
  };
}

/** The same facts for a navigation item the sidebar has not drawn yet. */
export function threadRowStatusInput(
  thread: ThreadNavigationItem,
  now: number = Date.now(),
): SidebarThreadStatusInput {
  return sidebarThreadStatusInput({
    now,
    limited: thread.limited,
    shelf: thread.shelf,
    activity: threadRowActivity(thread),
    unread: thread.unread === true,
    woke: thread.woke === true,
    waitingSince: thread.waitingSince,
    failed: thread.latestTurnFailed === true,
  });
}

export function buildFolderlessThreadNavigation(
  threads: ReadonlyArray<FolderlessThreadNavigationSource>,
): ReadonlyArray<ThreadNavigationItem> {
  return threads.map((thread) => ({
    ...(thread.toolsOff === true ? { toolsOff: true as const } : {}),
    ...(thread.awaitingInput === true
      ? { activity: "attention" as const, awaitingKind: thread.awaitingKind ?? "approval" }
      : thread.executing === true
        ? { activity: "working" as const }
        : {}),
    ...(thread.askEndsOnArchive === true ? { askEndsOnArchive: true as const } : {}),
    ...(thread.awaitingInput === true || thread.turnStartedAt === undefined
      ? {}
      : { turnStartedAt: thread.turnStartedAt }),
    ...(thread.awaitingInput === true || thread.liveStep === undefined
      ? {}
      : { liveStep: thread.liveStep }),
    ...(thread.limited === undefined ? {} : { limited: thread.limited }),
    ...(thread.latestTurnFailed === true ? { latestTurnFailed: true as const } : {}),
    ...(thread.stopId === undefined ? {} : { stopId: thread.stopId }),
    ...(thread.followUpOpen === undefined ? {} : { followUp: thread.followUpOpen }),
    ...(thread.lineageParentThreadId === undefined
      ? {}
      : { lineageParentThreadId: thread.lineageParentThreadId }),
    ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    ...(thread.providerInstanceId === undefined
      ? {}
      : { providerInstanceId: thread.providerInstanceId }),
    threadId: thread.threadId,
    title: thread.title,
    ...(thread.lastSequence === undefined
      ? {}
      : { unread: thread.lastSequence > thread.readSequence }),
    ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
    ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
    ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
    ...(thread.pinned === true ? { pinned: true } : {}),
    ...(thread.restartContinuationOff === true ? { restartContinuationOff: true } : {}),
    ...(thread.autoSettle === "never" ? { autoSettle: "never" as const } : {}),
    ...(thread.messageWake === true ? { messageWake: true } : {}),
    ...(thread.runningSubagentCount !== undefined && thread.runningSubagentCount > 0
      ? { runningSubagentCount: thread.runningSubagentCount }
      : {}),
  }));
}

const descriptors = {
  "new-thread": { id: "new-thread", label: "New thread" },
  inbox: { id: "inbox", label: "Inbox" },
  todos: { id: "todos", label: "To-dos" },
  automations: { id: "automations", label: "Automations" },
  agents: { id: "agents", label: "Agents" },
  "artifact-library": { id: "artifact-library", label: "Artifacts" },
  "image-library": { id: "image-library", label: "Image generator" },
  plugins: { id: "plugins", label: "Plugins" },
  "thread-board": { id: "thread-board", label: "Board" },
  "pull-requests": { id: "pull-requests", label: "Pull requests" },
  "github-issues": { id: "github-issues", label: "Issues" },
  "linear-issues": { id: "linear-issues", label: "Linear" },
  projects: { id: "projects", label: "Projects" },
} as const satisfies Record<SidebarNavigationDescriptorId, SidebarNavigationDescriptor>;

/** The delivery pages read this host's Projects independently of the open thread. */
export function buildSidebarNavigation(
  input: SidebarNavigationInput,
): ReadonlyArray<SidebarNavigationDescriptor> {
  return [
    ...(input.createThread === "available" ? [descriptors["new-thread"]] : []),
    ...(input.inbox === "available" ? [descriptors.inbox] : []),
    ...(input.githubIssues === "available" ? [descriptors["github-issues"]] : []),
    ...(input.pullRequests === "available" ? [descriptors["pull-requests"]] : []),
    ...(input.linearIssues === "available" ? [descriptors["linear-issues"]] : []),
    ...(input.projects === "available" ? [descriptors.projects] : []),
  ];
}

/**
 * Low-frequency destinations stay available without competing with the active
 * thread and Project tree. Like the primary places they are the same whichever
 * kind of thread is in front, and fail closed through the same input: a page
 * says itself what the host refuses there.
 */
export function buildSidebarAppMenu(
  input: SidebarNavigationInput,
): ReadonlyArray<SidebarNavigationDescriptor & { readonly id: SidebarAppMenuDescriptorId }> {
  return [
    ...(input.todos === "available" ? [descriptors.todos] : []),
    ...(input.threadBoard === "available" ? [descriptors["thread-board"]] : []),
    ...(input.agentsCenterEnabled ? [descriptors.agents] : []),
    ...(input.automationsEnabled ? [descriptors.automations] : []),
    ...(input.artifactLibrary === "available" ? [descriptors["artifact-library"]] : []),
    ...(input.imageLibrary === "available" ? [descriptors["image-library"]] : []),
    ...(input.plugins === "available" ? [descriptors.plugins] : []),
  ];
}

export function sidebarNavigationDescriptor(
  id: SidebarNavigationDescriptorId,
): SidebarNavigationDescriptor {
  return descriptors[id];
}

/**
 * Where a destination lives when the shell is untouched. Primary destinations
 * render as rows until the person hides them; workspace destinations stay in
 * the account menu until the person promotes them.
 */
export type SidebarDestinationPlacement = "primary" | "menu";

export interface SidebarDestination {
  readonly id: SidebarDestinationId;
  readonly label: string;
  readonly placement: SidebarDestinationPlacement;
}

/**
 * Every destination a person can arrange, in the shell's canonical order.
 * Named for what the person wants ("New thread") rather than the per-mode row
 * that renders it, so one customization covers Chat, Work, and Code.
 */
export const SIDEBAR_DESTINATIONS: ReadonlyArray<SidebarDestination> = [
  { id: "new-thread", label: "New thread", placement: "primary" },
  { id: "inbox", label: "Inbox", placement: "primary" },
  { id: "todos", label: "To-dos", placement: "menu" },
  { id: "board", label: "Board", placement: "menu" },
  { id: "github-issues", label: "Issues", placement: "primary" },
  { id: "pull-requests", label: "Pull requests", placement: "primary" },
  { id: "linear-issues", label: "Linear", placement: "primary" },
  { id: "projects", label: "Projects", placement: "primary" },
  { id: "agents", label: "Agents", placement: "menu" },
  { id: "automations", label: "Automations", placement: "menu" },
  { id: "artifact-library", label: "Artifacts", placement: "menu" },
  { id: "plugins", label: "Plugins", placement: "menu" },
];

/**
 * Effective placement a reader of the sidebar sees. "Menu" is the untouched
 * home of a workspace destination; it is never persisted, because a primary
 * destination has no menu to return to.
 */
export type SidebarDestinationPlacementVisibility = "shown" | "hidden" | "menu";

const destinationsById = new Map(
  SIDEBAR_DESTINATIONS.map((destination) => [destination.id, destination]),
);

function defaultPlacement(id: SidebarDestinationId): SidebarDestinationPlacement {
  return destinationsById.get(id)?.placement ?? "primary";
}

/** Destinations in the requested order, followed by unlisted ones canonically. */
export function sidebarDestinationOrder(
  customization: SidebarDestinationCustomization,
): ReadonlyArray<SidebarDestination> {
  const listed = customization.order
    .map((id) => destinationsById.get(id))
    .filter((destination): destination is SidebarDestination => destination !== undefined);
  const listedIds = new Set(customization.order);
  return [
    ...listed,
    ...SIDEBAR_DESTINATIONS.filter((destination) => !listedIds.has(destination.id)),
  ];
}

/**
 * Inbox is never hidden (maintainer decision, 2026-12-09): its count is the
 * one sign on the rail that an agent waits on the person, in every mode. A
 * store from before still decodes with Inbox hidden; that entry is read as
 * shown and dropped the next time the customization is saved.
 */
export function sidebarDestinationAlwaysShown(id: SidebarDestinationId): boolean {
  return id === "inbox";
}

export function sidebarDestinationVisibility(
  customization: SidebarDestinationCustomization,
  id: SidebarDestinationId,
): SidebarDestinationPlacementVisibility {
  if (sidebarDestinationAlwaysShown(id)) return "shown";
  const entry = customization.visibility.find((candidate) => candidate.id === id);
  if (entry !== undefined) return entry.visibility;
  return defaultPlacement(id) === "menu" ? "menu" : "shown";
}

export interface SidebarDestinationLayout {
  readonly rows: ReadonlyArray<SidebarNavigationDescriptorId>;
  readonly menu: ReadonlyArray<
    SidebarNavigationDescriptor & { readonly id: SidebarAppMenuDescriptorId }
  >;
  /**
   * The same workspace destinations when the sidebar's More row carries them
   * instead of the account menu. Exactly one of `menu` and `more` holds them:
   * a destination has one home, so nothing renders twice.
   */
  readonly more: ReadonlyArray<
    SidebarNavigationDescriptor & { readonly id: SidebarAppMenuDescriptorId }
  >;
}

function destinationRowId(id: SidebarDestinationId): SidebarNavigationDescriptorId | undefined {
  switch (id) {
    case "new-thread":
      return id;
    case "inbox":
      return "inbox";
    // The active thread's side panel and never a place of its own: on the rail
    // it came and went with the thread and moved every icon under it
    // (maintainer decision, 2026-12-23). A layout saved before then may still
    // name it.
    case "decisions":
      return undefined;
    case "todos":
      return "todos";
    case "board":
      return "thread-board";
    case "pull-requests":
      return "pull-requests";
    case "github-issues":
      return "github-issues";
    case "linear-issues":
      return "linear-issues";
    case "projects":
      return "projects";
    case "agents":
      return "agents";
    case "automations":
      return "automations";
    case "artifact-library":
      return "artifact-library";
    case "image-library":
      return "image-library";
    case "plugins":
      return "plugins";
  }
}

/**
 * Resolves the person's customization against what this host can offer right
 * now: a hidden destination is gone from rows, menu, and More alike, a
 * promoted one renders as a row only where the host serves it, and an
 * unavailable destination stays absent no matter what was requested.
 *
 * Where the menu-only destinations wait is the More row setting: beside the
 * rail under a More row, or in the account menu as they did before it shipped.
 */
export function layoutSidebarDestinations({
  input,
  customization,
  moreEnabled,
}: {
  readonly input: SidebarNavigationInput;
  readonly customization: SidebarDestinationCustomization;
  readonly moreEnabled: boolean;
}): SidebarDestinationLayout {
  const availableRows = new Set(buildSidebarNavigation(input).map((row) => row.id));
  const availableMenu = new Map<
    SidebarNavigationDescriptorId,
    SidebarDestinationLayout["menu"][number]
  >(buildSidebarAppMenu(input).map((descriptor) => [descriptor.id, descriptor] as const));
  const rows: SidebarNavigationDescriptorId[] = [];
  const menu: Array<SidebarNavigationDescriptor & { readonly id: SidebarAppMenuDescriptorId }> = [];
  const more: Array<SidebarNavigationDescriptor & { readonly id: SidebarAppMenuDescriptorId }> = [];
  const menuDestinations = moreEnabled ? more : menu;
  for (const destination of sidebarDestinationOrder(customization)) {
    const visibility = sidebarDestinationVisibility(customization, destination.id);
    if (visibility === "hidden") continue;
    const rowId = destinationRowId(destination.id);
    if (rowId === undefined) continue;
    const descriptor = availableMenu.get(rowId);
    if (descriptor !== undefined && visibility === "menu") menuDestinations.push(descriptor);
    else if (descriptor !== undefined || availableRows.has(rowId)) rows.push(rowId);
  }
  return { rows, menu, more };
}

export interface SidebarThreadTarget {
  readonly mode: ThreadRoute;
  readonly threadId: string;
}

/**
 * The thread a step from `current` opens among the rows the sidebar
 * draws, in the order it draws them, wrapping at either end. When the open
 * thread is not among them (folded away, filtered out) a step starts at the
 * first row going forward and at the last going back.
 */
export function adjacentThread(
  drawn: ReadonlyArray<SidebarThreadTarget>,
  current: SidebarThreadTarget | undefined,
  direction: "next" | "previous",
): SidebarThreadTarget | undefined {
  if (drawn.length === 0) return undefined;
  const at = drawn.findIndex(
    (row) => row.mode === current?.mode && row.threadId === current.threadId,
  );
  if (at === -1) return direction === "next" ? drawn[0] : drawn.at(-1);
  return drawn[(at + (direction === "next" ? 1 : -1) + drawn.length) % drawn.length];
}

/** The thread in the `position`th drawn row, counting from 1; none past the last row. */
export function threadAtPosition(
  drawn: ReadonlyArray<SidebarThreadTarget>,
  position: number,
): SidebarThreadTarget | undefined {
  return drawn[position - 1];
}

/** A thread one of the sidebar's lists draws, as a keyboard step opens it. */
export interface DrawnThread {
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string | undefined;
}

/** Keyboard navigation uses the row's own route, just like a click. */
export function drawnThreadToOpen(
  lists: {
    readonly [THREAD_ROUTE.text]: ReadonlyArray<DrawnThread>;
    readonly [THREAD_ROUTE.folder]: ReadonlyArray<DrawnThread>;
    readonly [THREAD_ROUTE.checkout]: ReadonlyArray<DrawnThread>;
  },
  { mode, threadId }: SidebarThreadTarget,
):
  | {
      readonly threadId: string;
      readonly title: string;
      readonly mode: ThreadRoute;
      readonly projectId?: string;
    }
  | undefined {
  const thread = lists[mode].find((candidate) => candidate.threadId === threadId);
  if (thread === undefined) return undefined;
  return {
    threadId,
    title: thread.title,
    mode,
    ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
  };
}
