import type { ChatThread } from "@octant/contracts/chat";
import type { CodeThread } from "@octant/contracts/code";
import type { OctantMode } from "@octant/contracts/modes";
import type { Thread } from "@octant/contracts/thread";
import type { WorkThread } from "@octant/contracts/work-threads";

/** Narrow a validated record for a resource-specific adapter. No predicate
 * here grants access. A host must still check the current binding and grants. */
export function hasThreadCheckout(thread: Thread): thread is CodeThread {
  return thread.checkoutId !== undefined;
}

export function hasThreadFolder(thread: Thread): thread is WorkThread | CodeThread {
  return thread.access !== undefined || hasThreadCheckout(thread);
}

export function isFolderlessThread(thread: Thread): thread is ChatThread {
  return !hasThreadFolder(thread);
}

/** Only for existing journal namespaces, transports, and saved references. */
export function threadRoute(thread: Thread): OctantMode {
  if (hasThreadCheckout(thread)) return "code";
  return hasThreadFolder(thread) ? "work" : "chat";
}
