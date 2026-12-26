import type {
  ChatThreadId,
  CodeThreadId,
  WindowId,
  WorkThreadId,
  ZenSpace,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { zenDeskThreads } from "@octant/domain";
import type { DeskThread, WindowReach } from "@octant/domain/shell-policy";
import type { PersistenceService } from "./persistence/persistenceService";
import type { WorkThreadProjection } from "./work/workThreadProjection";

/** Reads what one window shows now, or undefined for a scope with no workspace. */
export type WindowReachReader = (windowId: WindowId) => WindowReach | undefined;

/**
 * The Zen space in front of a window, bound by the Zen area once it is built.
 * Unbound, switched off, or with the desk closed, no thread on it counts.
 */
export interface ZenDeskSlot {
  current?: (windowId: WindowId) => ZenSpace | undefined;
}

export interface WindowReachSources {
  readonly persistence: Pick<
    PersistenceService,
    "readWindowWorkspace" | "readChatThread" | "readCodeThread"
  >;
  readonly workThreads: Pick<WorkThreadProjection, "read">;
  readonly zenDesk: ZenDeskSlot;
}

/**
 * The one reader every check asks before it judges a Project a window names:
 * the window's own persisted workspace, and the threads on the Zen desk while
 * that desk is in front of it.
 *
 * A desk thread's Project comes from the thread's own record. The card stores
 * the Project the thread had when it was pinned, which may have changed since.
 * A scope with no workspace, such as a paired device, gets no reach from a
 * desk.
 */
export function createWindowReachReader(sources: WindowReachSources): WindowReachReader {
  const deskThreads = (windowId: WindowId): ReadonlyArray<DeskThread> => {
    const space = sources.zenDesk.current?.(windowId);
    if (space === undefined) return [];
    return zenDeskThreads(space).flatMap((source): ReadonlyArray<DeskThread> => {
      if (String(source.hostId) !== String(LOCAL_HOST_ID)) return [];
      const thread = readThread(sources, source.mode, source.threadId);
      return thread === undefined ||
        thread.lifecycle === "deleting" ||
        thread.lifecycle === "deleted"
        ? []
        : [
            {
              mode: source.mode,
              threadId: String(source.threadId),
              projectId: thread.projectId ?? null,
            },
          ];
    });
  };
  return (windowId) => {
    const workspace = sources.persistence.readWindowWorkspace(windowId)?.workspace;
    if (workspace === undefined) return undefined;
    // Read at most once for each question, and only when a check gets that far.
    let read: ReadonlyArray<DeskThread> | undefined;
    return {
      contextByMode: workspace.contextByMode,
      layouts: workspace.layouts,
      deskThreads: () => (read ??= deskThreads(windowId)),
    };
  };
}

function readThread(
  sources: WindowReachSources,
  mode: DeskThread["mode"],
  threadId: ChatThreadId | WorkThreadId | CodeThreadId,
) {
  switch (mode) {
    case "chat":
      return sources.persistence.readChatThread(threadId as ChatThreadId);
    case "work":
      return sources.workThreads.read(threadId as WorkThreadId);
    case "code":
      return sources.persistence.readCodeThread(threadId as CodeThreadId);
  }
}
