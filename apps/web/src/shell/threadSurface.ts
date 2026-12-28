import type { HostId } from "@octant/contracts/host";
import type { OctantMode } from "@octant/contracts/modes";
import { decodeWorkspaceTabId, type WorkspaceTab } from "@octant/contracts/shell";
import type { Thread } from "@octant/contracts/thread";

/** A layout needs the thread identity and title. It must never hold a copy of its permissions. */
export type ThreadPaneTarget = Pick<Thread, "id" | "title" | "projectId">;

/** Clicks, pins and drops use the same tab identity, including on older hosts. */
export function threadSurface(
  mode: OctantMode,
  thread: ThreadPaneTarget,
  hostId?: HostId,
): WorkspaceTab {
  const id = decodeWorkspaceTabId(crypto.randomUUID());
  const { id: threadId, title } = thread;
  if (mode === "chat") return { kind: "chat-thread", id, threadId, mode, title };
  const fields = { id, threadId, title, ...(hostId === undefined ? {} : { hostId }) };
  return mode === "code"
    ? { kind: "code-overview", mode, ...fields }
    : { kind: "work-thread", mode, ...fields };
}
