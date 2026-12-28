import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { HostId } from "@octant/contracts/host";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { decodeWorkspaceTabId, type WorkspaceTab } from "@octant/contracts/shell";
import type { Thread } from "@octant/contracts/thread";

/** A layout needs the thread identity and title. It must never hold a copy of its permissions. */
export type ThreadPaneTarget = Pick<Thread, "id" | "title" | "projectId">;

/** Clicks, pins and drops use the same tab identity, including on older hosts. */
export function threadSurface(
  mode: ThreadRoute,
  thread: ThreadPaneTarget,
  hostId?: HostId,
): WorkspaceTab {
  const id = decodeWorkspaceTabId(crypto.randomUUID());
  const { id: threadId, title } = thread;
  return {
    kind: "thread",
    id,
    threadId,
    title,
    mode,
    ...(mode === THREAD_ROUTE.text || hostId === undefined ? {} : { hostId }),
  };
}
