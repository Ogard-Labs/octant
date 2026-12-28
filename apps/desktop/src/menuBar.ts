import type {
  FleetActivity,
  FleetActivitySource,
  FleetActivityThread,
} from "@octant/contracts/fleet-activity";
import { canRunHostAction, type HostAction, type LocalHostSnapshot } from "./hostLifecycle";
import { displayLabelText } from "@octant/domain/display-masking-policy";
import { shortAge } from "@octant/domain/short-age";
import { desktopDisplayMask } from "./desktopDisplayMask";

export type MenuBarThreadMode = FleetActivityThread["mode"];

import type {
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarRecentThread,
} from "./menuBarOpenThread";
export { decodeMenuBarOpenThread, type MenuBarOpenThread } from "./menuBarOpenThread";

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
  readonly waitKind?: FleetActivityThread["waitKind"];
  readonly since?: string;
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
    ...(state === "needs-you" && thread.waitKind !== undefined
      ? { waitKind: thread.waitKind }
      : {}),
    ...(state !== "done" && thread.since !== undefined ? { since: thread.since } : {}),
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
 * reported on the latest read. Finished since you looked is the one thing the host
 * cannot say, because only this app knows when the person last opened a
 * thread: a thread that left the host's list between two reads finished, and
 * it stays done until it is opened or runs again. A cut or failed read proves
 * nothing about a thread it left out, and a state seen only on a terminal's
 * screen is a guess, so neither can ever produce a done row.
 */
export class MenuBarFleet {
  #active = new Map<string, FleetActivityThread>();
  #done = new Map<string, MenuBarFleetThread>();
  #recentWindow: number | undefined;
  #recents: ReadonlyArray<MenuBarRecentThread> = [];

  /** The last foreground window may still refresh titles and remove archived
   * rows in the background. An unrelated window cannot replace its list. */
  reportRecents(
    windowId: number,
    focused: boolean,
    rows: ReadonlyArray<MenuBarRecentThread>,
  ): void {
    if (!focused && this.#recentWindow !== windowId) return;
    this.#recentWindow = windowId;
    this.#recents = rows;
  }

  recents(): ReadonlyArray<MenuBarRecentThread> {
    return this.#recents;
  }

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
    this.#recentWindow = undefined;
    this.#recents = [];
  }

  threads(): ReadonlyArray<MenuBarFleetThread> {
    return [
      ...[...this.#active.values()].map((thread) => fleetThread(thread, thread.state)),
      ...this.#done.values(),
    ];
  }
}

type MenuBarRow = MenuBarFleetThread | (MenuBarRecentThread & { readonly state: "recent" });

export interface MenuBarItem {
  readonly id:
    | "thread"
    | "separator"
    | "local-host"
    | "status"
    | "activity"
    | "open-app"
    | "navigator"
    | "search-threads"
    | "inbox"
    | "providers"
    | "open-web"
    | "start-new-agent"
    | "start-host"
    | "stop-host"
    | "restart-host"
    | "diagnostics"
    | "fully-quit";
  readonly thread?: MenuBarRow;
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

function threadLabel(thread: MenuBarRow, now: number): string {
  const title = thread.title.length > 44 ? `${thread.title.slice(0, 43)}…` : thread.title;
  const project =
    thread.projectName === undefined
      ? ""
      : ` · ${thread.projectName.length > 28 ? `${thread.projectName.slice(0, 27)}…` : thread.projectName}`;
  const label = `${title} — ${MODE_LABELS[thread.mode]}${project}`;
  if (thread.state === "recent" || thread.state === "done") return label;
  if (thread.activitySource === "screen") return `${label} · seen in terminal`;
  const kind =
    thread.waitKind === "permission"
      ? " · Permission"
      : thread.waitKind === "input"
        ? " · Input"
        : "";
  const age = shortAge(thread.since, now);
  return age === undefined ? label + kind : `${label}${kind} · ${age}`;
}

function threadToolTip(thread: MenuBarRow): string {
  if (thread.state === "recent") return thread.title;
  if (thread.activitySource === "screen") {
    return "Looks busy in a terminal pane · Octant does not notify for it";
  }
  const source = thread.activitySource === "session" ? "the live session" : "the journal";
  if (thread.state === "needs-you") return `Waiting on you · read from ${source}`;
  if (thread.state === "working") return `Working · read from ${source}`;
  return `Finished since you last opened it · read from ${source}`;
}

/** The mark belongs to the most urgent state. Hover still describes the other groups. */
export function menuBarIndicator(
  snapshot: LocalHostSnapshot,
  fleet: ReadonlyArray<MenuBarFleetThread>,
): { readonly title: string; readonly toolTip: string } {
  if (snapshot.state === "stopped" || snapshot.state === "starting") {
    return { title: "", toolTip: `Octant — ${stateLabel(snapshot)}` };
  }
  const counts = { "needs-you": 0, working: 0, done: 0 };
  for (const thread of fleet) {
    if (thread.activitySource !== "screen") counts[thread.state] += 1;
  }
  const waiting = counts["needs-you"];
  const summary: string[] = [];
  if (snapshot.attentionRequired) summary.push(attentionLabel(snapshot));
  if (waiting > 0) summary.push(`${waiting} ${waiting === 1 ? "needs" : "need"} you`);
  if (counts.working > 0) summary.push(`${counts.working} working`);
  if (counts.done > 0) summary.push(`${counts.done} finished since you looked`);
  const title = snapshot.attentionRequired
    ? "!"
    : waiting > 0
      ? String(waiting)
      : counts.working > 0
        ? "•"
        : "";
  return { title, toolTip: `Octant — ${summary.join(" · ") || stateLabel(snapshot)}` };
}

/**
 * What the person can do about the mark. "Attention needed" alone named no
 * cause, and the diagnostics said only "yes": with four providers waiting for
 * setup the menu bar showed "!" for weeks and nothing said which screen held
 * the answer. The menu opens that screen itself, so its words leave the page
 * out: a native menu takes the "&" in the page's name for a shortcut mark.
 */
function attentionLabel(snapshot: LocalHostSnapshot): string {
  if (snapshot.attentionReason === "provider-stopped") {
    return "A provider stopped during a task";
  }
  if (snapshot.attentionReason === "provider-not-ready") {
    return "A provider needs setup";
  }
  if (snapshot.activityUnconfirmed === true) return "The host did not answer";
  return "Attention needed";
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

function threadItem(source: MenuBarRow, mask: typeof desktopDisplayMask, now: number): MenuBarItem {
  // The native menu signature includes the thread. Mask before shortening
  // labels and leave the routing IDs and original roster intact.
  const thread = mask.enabled
    ? {
        ...source,
        title: displayLabelText(source.title, mask),
        ...(source.projectName === undefined
          ? {}
          : { projectName: displayLabelText(source.projectName, mask) }),
      }
    : source;
  return {
    id: "thread",
    label: threadLabel(thread, now),
    toolTip: threadToolTip(thread),
    enabled: true,
    thread,
  };
}

export function buildMenuBarItems(
  snapshot: LocalHostSnapshot,
  fleet: ReadonlyArray<MenuBarFleetThread> = [],
  mask = desktopDisplayMask,
  recent: ReadonlyArray<MenuBarRecentThread> = [],
  now = Date.now(),
  navigatorStatus: MenuBarNavigatorStatus = "idle",
): ReadonlyArray<MenuBarItem> {
  const separator: MenuBarItem = { id: "separator", label: "", enabled: false };
  const items: MenuBarItem[] = [];
  const available = snapshot.state === "running" || snapshot.state === "attention-required";
  if (available && snapshot.attentionRequired) {
    const provider =
      snapshot.attentionReason === "provider-not-ready" ||
      snapshot.attentionReason === "provider-stopped";
    items.push(
      {
        id: "status",
        label: attentionLabel(snapshot),
        enabled: false,
      },
      provider
        ? { id: "providers", label: "Open Provider Settings…", enabled: true }
        : { id: "diagnostics", label: "Open redacted diagnostics", enabled: true },
      separator,
    );
  }
  function addGroup(state: MenuBarFleetThread["state"], label: string): void {
    if (!available) return;
    const group = fleet.filter((thread) => thread.state === state);
    if (group.length === 0) return;
    items.push({ id: "activity", label: `${label} · ${group.length}`, enabled: false });
    for (const thread of group.slice(0, 6)) items.push(threadItem(thread, mask, now));
    if (state === "needs-you") items.push({ id: "inbox", label: "Open Inbox", enabled: true });
    items.push(separator);
  }
  addGroup("needs-you", "Needs you");
  if (available && navigatorStatus !== "unsupported") {
    const status = {
      "needs-you": "Needs you",
      working: "Replying…",
      unread: "New reply",
      failed: "Reply failed",
      idle: "",
    }[navigatorStatus];
    items.push(
      { id: "activity", label: "Bots", enabled: false },
      { id: "navigator", label: status ? `Navigator · ${status}` : "Navigator", enabled: true },
      separator,
    );
  }
  items.push(
    { id: "open-app", label: "Open Octant", enabled: true },
    { id: "start-new-agent", label: "New thread…", enabled: snapshot.state !== "stopped" },
    { id: "search-threads", label: "Search threads…", enabled: available },
    separator,
  );
  addGroup("working", "Working");
  addGroup("done", "Finished since you looked");
  if (snapshot.state === "running" && fleet.length === 0 && recent.length > 0) {
    items.push({ id: "activity", label: "Recent threads", enabled: false });
    for (const thread of recent.slice(0, 2)) {
      items.push(threadItem({ ...thread, state: "recent" }, mask, now));
    }
    items.push(separator);
  }
  return [
    ...items,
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
  // The diagnostics have no button that opens the page, so they name it.
  const page =
    snapshot.attentionReason === "provider-not-ready" ? " (Settings › Providers & Models)" : "";
  return [
    "Octant host diagnostics",
    `State: ${stateLabel(snapshot)}`,
    `Ownership: ${snapshot.ownership ?? "unavailable"}`,
    `Endpoint: ${origin}`,
    `Active agents: ${snapshot.activeAgentCount}`,
    `Attention needed: ${snapshot.attentionRequired ? attentionLabel(snapshot) + page : "no"}`,
  ].join("\n");
}

function safeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "unavailable";
  }
}
