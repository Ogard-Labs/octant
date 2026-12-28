import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadWithoutFolder } from "@octant/contracts/folderless-threads";
import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { Thread } from "@octant/contracts/thread";
import type { ThreadWithFolderGrant } from "@octant/contracts/folder-threads";

/** Narrow a validated record for a resource-specific adapter. No predicate
 * here grants access. A host must still check the current binding and grants. */
export function hasThreadCheckout(thread: Thread): thread is ThreadWithCheckout {
  return thread.checkoutId !== undefined;
}

export function hasThreadFolder(
  thread: Thread,
): thread is ThreadWithFolderGrant | ThreadWithCheckout {
  return thread.access !== undefined || hasThreadCheckout(thread);
}

export function isFolderlessThread(thread: Thread): thread is ThreadWithoutFolder {
  return !hasThreadFolder(thread);
}

/** Only for existing journal namespaces, transports, and saved references. */
export function threadRoute(thread: Pick<Thread, "id" | "checkoutId" | "access">): ThreadRoute {
  if (thread.checkoutId !== undefined) return THREAD_ROUTE.checkout;
  return thread.access !== undefined ? THREAD_ROUTE.folder : THREAD_ROUTE.text;
}
