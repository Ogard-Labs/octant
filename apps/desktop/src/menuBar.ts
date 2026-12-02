import type {
  FleetActivity,
  FleetActivitySource,
  FleetActivityThread,
} from "@octant/contracts/fleet-activity";
import { canRunHostAction, type HostAction, type LocalHostSnapshot } from "./hostLifecycle";

export type MenuBarThreadMode = FleetActivityThread["mode"];

/** A thread a window shows, or the one a menu-bar row opens. */
export type { MenuBarOpenThread } from "@octant/contracts/desktop-bridge";
import type { MenuBarOpenThread } from "@octant/contracts/desktop-bridge";

/** A window's report of the thread it shows; `undefined` when it shows none. */
export function decodeMenuBarOpenThread(value: unknown): MenuBarOpenThread | undefined {
  if (value === null) return undefined;
  if (
    typeof value !== "object" ||
    Object.keys(value).length !== 2 ||
    !("mode" in value) ||
    (value.mode !== "chat" && value.mode !== "work" && value.mode !== "code") ||
    !("threadId" in value) ||
    typeof value.threadId !== "string" ||
    value.threadId.length === 0 ||
    value.threadId.length > 128
  ) {
    throw new TypeError("Invalid menu thread");
  }
  return { mode: value.mode, threadId: value.threadId };
}

export function openMenuBarOffer<T>(
  owner: string,
  windows: ReadonlyArray<{ readonly windowId: string; readonly window: T }>,
  ready: (window: T) => boolean,
  open: (window: T) => void,
): "opened" | "offer-window-unavailable" {
  const window = windows.find((context) => context.windowId === owner)?.window;
  if (window === undefined || !ready(window)) return "offer-window-unavailable";
  open(window);
  return "opened";
}

export interface MenuBarFleetThread {
  readonly offerWindowId?: string;
  readonly mode: MenuBarThreadMode;
  readonly threadId: string;
  readonly title: string;
  readonly projectName?: string;
  readonly state: "needs-you" | "working" | "done";
  readonly activitySource: FleetActivitySource;
}

const MAX_DONE_THREADS = 32;

function fleetThread(
  thread: FleetActivityThread,
  state: MenuBarFleetThread["state"],
): MenuBarFleetThread {
  return {
    mode: thread.mode,
    threadId: thread.threadId,
    ...(state === "needs-you" && thread.offerWindowId !== undefined
      ? { offerWindowId: thread.offerWindowId }
      : {}),
    title: thread.title,
    ...(thread.projectName === undefined ? {} : { projectName: thread.projectName }),
    state,
    activitySource: thread.activitySource,
  };
}

function threadKey(thread: MenuBarOpenThread): string {
  return `${thread.mode}:${thread.threadId}`;
}

/**
 * The menu bar's roster, built from the host's fleet read.
 *
 * Needs-you and working are exactly what the host's journal and live sessions
 * reported on the latest read. Done since you looked is the one thing the host
 * cannot say, because only this app knows when the person last opened a
 * thread: a thread that left the host's list between two reads finished, and
 * it stays done until it is opened or runs again. A cut or failed read proves
 * nothing about a thread it left out, and a state seen only on a terminal's
 * screen is a guess, so neither can ever produce a done row.
 */
export class MenuBarFleet {
  #active = new Map<string, FleetActivityThread>();
  #done = new Map<string, MenuBarFleetThread>();

  /** Fold one successful host read; `watching` are threads a focused window shows. */
  observe(activity: FleetActivity, watching: ReadonlyArray<MenuBarOpenThread> = []): void {
    const next = new Map(activity.threads.map((thread) => [threadKey(thread), thread] as const));
    if (activity.truncated) {
      for (const [key, thread] of this.#active) if (!next.has(key)) next.set(key, thread);
    }
    const watched = new Set(watching.map(threadKey));
    const finished = new Map<string, MenuBarFleetThread>();
    for (const [key, previous] of this.#active) {
      if (next.has(key) || watched.has(key) || previous.activitySource === "screen") continue;
      finished.set(key, fleetThread(previous, "done"));
    }
    const done = new Map([...finished, ...this.#done]);
    for (const key of next.keys()) done.delete(key);
    this.#done = new Map([...done].slice(0, MAX_DONE_THREADS));
    this.#active = next;
  }

  /** The person opened this thread, so whatever finished there has been seen. */
  looked(thread: MenuBarOpenThread): void {
    this.#done.delete(threadKey(thread));
  }

  /** The host stopped or was replaced; nothing it said still holds. */
  clear(): void {
    this.#active = new Map();
    this.#done = new Map();
  }

  threads(): ReadonlyArray<MenuBarFleetThread> {
    return [
      ...[...this.#active.values()].map((thread) => fleetThread(thread, thread.state)),
      ...this.#done.values(),
    ];
  }
}

export interface MenuBarItem {
  readonly id:
    | "thread"
    | "separator"
    | "local-host"
    | "status"
    | "activity"
    | "open-app"
    | "open-web"
    | "start-new-agent"
    | "shutdown-progress"
    | "prepare-to-shut-down"
    | "start-host"
    | "stop-host"
    | "restart-host"
    | "diagnostics"
    | "fully-quit";
  readonly thread?: MenuBarFleetThread;
  readonly toolTip?: string;
  readonly submenu?: ReadonlyArray<MenuBarItem>;
  readonly label: string;
  readonly enabled: boolean;
}

const MODE_LABELS: Record<MenuBarThreadMode, string> = {
  chat: "Chat",
  work: "Work",
  code: "Code",
};

function threadLabel(thread: MenuBarFleetThread): string {
  const title = thread.title.length > 44 ? `${thread.title.slice(0, 43)}…` : thread.title;
  const project =
    thread.projectName === undefined
      ? ""
      : ` · ${thread.projectName.length > 28 ? `${thread.projectName.slice(0, 27)}…` : thread.projectName}`;
  const screen = thread.activitySource === "screen" ? " · seen in terminal" : "";
  return `${title} — ${MODE_LABELS[thread.mode]}${project}${screen}`;
}

function threadToolTip(thread: MenuBarFleetThread): string {
  if (thread.activitySource === "screen") {
    return "Looks busy in a terminal pane · Octant does not notify for it";
  }
  const source = thread.activitySource === "session" ? "the live session" : "the journal";
  if (thread.state === "needs-you") return `Waiting on you · read from ${source}`;
  if (thread.state === "working") return `Running · read from ${source}`;
  return `Finished since you last opened it · read from ${source}`;
}

/** How far a Prepare to shut down batch has come, as its window last reported. */
export interface MenuBarShutdownProgress {
  readonly ended: number;
  readonly total: number;
}

/**
 * Prepare to shut down in the menu bar: offered while the window last saw this
 * host in a hub with another member, and the progress of a batch it runs.
 */
export interface MenuBarShutdown {
  readonly offered: boolean;
  readonly progress?: MenuBarShutdownProgress;
}

/** A window's progress report; `undefined` when no batch runs. */
export function decodeMenuBarShutdownProgress(value: unknown): MenuBarShutdownProgress | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object" || Object.keys(value).length !== 2) {
    throw new TypeError("Invalid shutdown progress");
  }
  const ended = Reflect.get(value, "ended");
  const total = Reflect.get(value, "total");
  if (
    typeof ended !== "number" ||
    typeof total !== "number" ||
    !Number.isSafeInteger(ended) ||
    !Number.isSafeInteger(total) ||
    ended < 0 ||
    total < 1 ||
    ended > total ||
    total > 10_000
  ) {
    throw new TypeError("Invalid shutdown progress");
  }
  return { ended, total };
}

/**
 * The text beside the menu-bar glyph: `!` while the host itself needs
 * attention, then a running Prepare to shut down batch's progress, because
 * the person is waiting on it to switch the computer off, otherwise how many
 * threads wait on the person. A state seen only on screen never counts.
 */
export function menuBarTitle(
  snapshot: LocalHostSnapshot,
  fleet: ReadonlyArray<MenuBarFleetThread>,
  shutdownProgress?: MenuBarShutdownProgress,
): string {
  if (snapshot.attentionRequired) return "!";
  if (shutdownProgress !== undefined) {
    return `${String(shutdownProgress.ended)}/${String(shutdownProgress.total)}`;
  }
  const waiting = fleet.filter(
    (thread) => thread.state === "needs-you" && thread.activitySource !== "screen",
  ).length;
  return waiting === 0 ? "" : String(waiting);
}

/**
 * What the person can do about the mark. "Attention needed" alone named no
 * cause, and the diagnostics said only "yes": with four providers waiting for
 * setup the menu bar showed "!" for weeks and nothing said which screen held
 * the answer.
 */
function attentionLabel(snapshot: LocalHostSnapshot): string {
  if (snapshot.attentionReason === "provider-stopped") {
    return "A provider stopped during a task";
  }
  if (snapshot.attentionReason === "provider-not-ready") {
    return "A provider needs setup (Settings › Providers)";
  }
  if (snapshot.activityUnconfirmed === true) return "The host did not answer";
  return "Attention needed";
}

/** The host's state in the words the menu bar and the app menu both show. */
export function hostStateLabel(snapshot: LocalHostSnapshot): string {
  return stateLabel(snapshot);
}

function stateLabel(snapshot: LocalHostSnapshot): string {
  if (snapshot.state === "attention-required") return attentionLabel(snapshot);
  if (snapshot.state === "running") return "Running";
  if (snapshot.state === "starting") return "Starting";
  return "Stopped";
}

function actionEnabled(snapshot: LocalHostSnapshot, action: HostAction): boolean {
  return canRunHostAction(snapshot, action);
}

export function buildMenuBarItems(
  snapshot: LocalHostSnapshot,
  fleet: ReadonlyArray<MenuBarFleetThread> = [],
  shutdown: MenuBarShutdown = { offered: false },
): ReadonlyArray<MenuBarItem> {
  const separator: MenuBarItem = { id: "separator", label: "", enabled: false };
  const taskItems: MenuBarItem[] = [];
  if (snapshot.state !== "stopped") {
    for (const [state, label] of [
      ["needs-you", "Needs you"],
      ["working", "Working"],
      ["done", "Done since you looked"],
    ] as const) {
      const group = fleet.filter((thread) => thread.state === state);
      if (group.length === 0) continue;
      taskItems.push(separator, {
        id: "activity",
        label: `${label} · ${group.length}`,
        enabled: false,
      });
      for (const thread of group.slice(0, 6)) {
        taskItems.push({
          id: "thread",
          label: threadLabel(thread),
          toolTip: threadToolTip(thread),
          enabled: true,
          thread,
        });
      }
    }
  }
  const shutdownItems: MenuBarItem[] = [];
  if (shutdown.offered || shutdown.progress !== undefined) {
    shutdownItems.push(separator);
    if (shutdown.progress !== undefined) {
      shutdownItems.push({
        id: "shutdown-progress",
        label: `Moving threads · ${String(shutdown.progress.ended)} of ${String(shutdown.progress.total)}`,
        enabled: false,
      });
    }
    shutdownItems.push({
      id: "prepare-to-shut-down",
      label: "Prepare to shut down…",
      enabled: snapshot.state !== "stopped",
    });
  }
  return [
    { id: "open-app", label: "Open Octant", enabled: true },
    { id: "start-new-agent", label: "New thread…", enabled: snapshot.state !== "stopped" },
    ...taskItems,
    ...shutdownItems,
    separator,
    {
      id: "local-host",
      label: "Local host",
      enabled: true,
      submenu: [
        { id: "status", label: `Status: ${stateLabel(snapshot)}`, enabled: false },
        { id: "open-web", label: "Open local web app", enabled: snapshot.state !== "stopped" },
        separator,
        ...(snapshot.state === "stopped"
          ? [
              {
                id: "start-host" as const,
                label: "Start local host",
                enabled: actionEnabled(snapshot, "start"),
              },
            ]
          : [
              {
                id: "stop-host" as const,
                label: "Stop local host",
                enabled: actionEnabled(snapshot, "stop"),
              },
              {
                id: "restart-host" as const,
                label: "Restart local host",
                enabled: actionEnabled(snapshot, "restart"),
              },
            ]),
        separator,
        { id: "diagnostics", label: "Open redacted diagnostics", enabled: true },
      ],
    },
    separator,
    { id: "fully-quit", label: "Quit Octant", enabled: true },
  ];
}

export function formatRedactedHostDiagnostics(snapshot: LocalHostSnapshot): string {
  const origin = snapshot.url === undefined ? "unavailable" : safeOrigin(snapshot.url);
  return [
    "Octant host diagnostics",
    `State: ${stateLabel(snapshot)}`,
    `Ownership: ${snapshot.ownership ?? "unavailable"}`,
    `Endpoint: ${origin}`,
    `Active agents: ${snapshot.activeAgentCount}`,
    `Attention needed: ${snapshot.attentionRequired ? attentionLabel(snapshot) : "no"}`,
  ].join("\n");
}

function safeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "unavailable";
  }
}
