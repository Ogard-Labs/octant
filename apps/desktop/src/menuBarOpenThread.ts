// Shared with the sandboxed preload. Keep native menu presentation and its
// dependencies in the main process.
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
