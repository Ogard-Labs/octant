import type {
  ChatThreadId,
  CodeThreadId,
  WindowId,
  WorkThreadId,
  ZenSpace,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { zenDeskThreads } from "@octant/domain";
import {
  defaultWindowWorkspace,
  type DeskThread,
  type WindowReach,
} from "@octant/domain/shell-policy";
import type { PersistenceService } from "./persistence/persistenceService";
import type { WorkThreadProjection } from "./work/workThreadProjection";

/** Reads what one window shows now, or undefined for a scope that shows nothing here. */
export type WindowReachReader = (windowId: WindowId) => WindowReach | undefined;

/** What the Zen area knows of the desks in front of this computer's windows. */
export interface ZenDesks {
  /** False once a window closed. Its desk record stays, with nobody looking at it. */
  readonly isWindowLive: (windowId: WindowId) => boolean;
  /** The space in front of a window, or undefined with Zen off or the desk closed. */
  readonly inFront: (windowId: WindowId) => ZenSpace | undefined;
}

/** Bound by the Zen area once it is built. Unbound, no thread on a desk counts. */
export interface ZenDeskSlot {
  current?: ZenDesks;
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
 * that desk is in front of it. A closed window has no desk in front of it.
 *
 * A desk thread's Project comes from the thread's own record. The card stores
 * the Project the thread had when it was pinned, which may have changed since.
 * A scope that is no window of this computer, such as a paired device, gets no
 * reach from a desk.
 */
export function createWindowReachReader(sources: WindowReachSources): WindowReachReader {
  const deskThreads = (windowId: WindowId): ReadonlyArray<DeskThread> => {
    const desks = sources.zenDesk.current;
    if (desks === undefined || !desks.isWindowLive(windowId)) return [];
    const space = desks.inFront(windowId);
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
    if (workspace === undefined) {
      // A window that went straight to its desk has saved nothing about its
      // panes yet, and still shows the threads there.
      const shown = deskThreads(windowId);
      if (shown.length === 0) return undefined;
      const { contextByMode, layouts } = defaultWindowWorkspace(windowId);
      return { contextByMode, layouts, deskThreads: () => shown };
    }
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
