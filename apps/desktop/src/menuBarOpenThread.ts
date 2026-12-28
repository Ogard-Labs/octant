// Shared with the sandboxed preload. Keep native menu presentation and its
// dependencies in the main process.
/** A thread a window shows, or the one a menu-bar row opens. */
export type {
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarRecentThread,
  MenuBarTask,
} from "@octant/contracts/desktop-bridge";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarRecentThread,
  MenuBarTask,
} from "@octant/contracts/desktop-bridge";

/** A window's report of the thread it shows; `undefined` when it shows none. */
export function decodeMenuBarOpenThread(value: unknown): MenuBarOpenThread | undefined {
  if (value === null) return undefined;
  const thread = openThread(value);
  if (thread === undefined) throw new TypeError("Invalid menu thread");
  return thread;
}

export function decodeMenuBarNavigatorStatus(value: unknown): MenuBarNavigatorStatus {
  switch (value) {
    case "idle":
    case "needs-you":
    case "working":
    case "failed":
    case "unread":
    case "unsupported":
      return value;
    default:
      throw new TypeError("Invalid Navigator status");
  }
}

/** Discard malformed menu activations before they reach the renderer. */
export function decodeMenuBarTask(value: unknown): MenuBarTask | undefined {
  if (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 1 &&
    "destination" in value &&
    (value.destination === "search-threads" ||
      value.destination === "inbox" ||
      value.destination === "providers" ||
      value.destination === "navigator" ||
      value.destination === "quick-navigator")
  ) {
    return { destination: value.destination };
  }
  return openThread(value);
}

function openThread(value: unknown): MenuBarOpenThread | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    Object.keys(value).length !== 2 ||
    !("mode" in value) ||
    (value.mode !== THREAD_ROUTE.text &&
      value.mode !== THREAD_ROUTE.folder &&
      value.mode !== THREAD_ROUTE.checkout) ||
    !("threadId" in value) ||
    typeof value.threadId !== "string" ||
    value.threadId.length === 0 ||
    value.threadId.length > 128
  ) {
    return undefined;
  }
  return { mode: value.mode, threadId: value.threadId };
}

/** Keep the window's display hints bounded on both sides of the preload. */
export function decodeMenuBarRecents(value: unknown): ReadonlyArray<MenuBarRecentThread> {
  if (!Array.isArray(value) || value.length > 2) throw new TypeError("Invalid recent threads");
  return value.map((row: unknown) => {
    if (
      typeof row !== "object" ||
      row === null ||
      !("mode" in row) ||
      !("threadId" in row) ||
      !("title" in row) ||
      Object.keys(row).some((key) => !["mode", "threadId", "title", "projectName"].includes(key))
    )
      throw new TypeError("Invalid recent thread");
    const thread = openThread({ mode: row.mode, threadId: row.threadId });
    if (thread === undefined) throw new TypeError("Invalid recent thread");
    return {
      ...thread,
      title: menuText(row.title),
      ...("projectName" in row ? { projectName: menuText(row.projectName) } : {}),
    };
  });
}

function menuText(value: unknown): string {
  if (typeof value !== "string" || value.length > 200 || value.trim() === "") {
    throw new TypeError("Invalid recent thread label");
  }
  return value.replace(/\s+/g, " ").trim();
}
