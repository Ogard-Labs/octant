// Holding the threads another member's agents started here to that member's
// grant as it now stands, once the person lowers it.

import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { ProjectId, FolderThreadAccess } from "@octant/contracts";
import { folderThreadAccessWithin } from "@octant/domain";

/** A folder or checkout thread here, as the hold reads it. */
export interface HeldThread {
  readonly threadId: string;
  readonly mode: FolderBoundRoute;
  readonly projectId: ProjectId;
  readonly level: FolderThreadAccess;
}

export interface PeerGrantHoldDependencies {
  /** The threads members' agents started here, newest first. */
  readonly startedThreads: () => ReadonlyArray<{
    readonly threadId: string;
    readonly memberId: string;
  }>;
  readonly thread: (threadId: string) => HeldThread | undefined;
  /** The grant's level for that member in a Project now, or undefined where it names none. */
  readonly grantLevel: (memberId: string, projectId: ProjectId) => FolderThreadAccess | undefined;
  /** The same level change a person's own choice on the thread makes. */
  readonly setLevel: (thread: HeldThread, level: FolderThreadAccess) => Promise<void>;
  /** Stops the thread's running turn, if any, and every child run it started. */
  readonly stop: (thread: HeldThread) => Promise<void>;
  /** The person's own Pause on the thread's queue: nothing queued starts until they resume it. */
  readonly pauseQueue: (thread: HeldThread) => Promise<void>;
}

/**
 * After a person lowers or narrows a member's grant, nothing that member's
 * agents started here runs above it. Each such thread above the grant's level
 * for its Project is set to that level at once, and then any turn running on
 * it is stopped, because a turn keeps the level it started with. The level
 * changes first, so a send queued on it runs at the new level when it starts.
 * A thread whose level cannot be changed (tried twice, the second time on the
 * thread as it then stands), or whose Project the grant no longer names, has
 * its queue paused as well as its turn stopped, so nothing queued runs with no
 * grant behind it; the pause is the person's to lift. One thread that cannot
 * be held does not stop the rest.
 */
export async function holdMemberThreadsToGrant(
  deps: PeerGrantHoldDependencies,
  memberId: string,
): Promise<ReadonlyArray<string>> {
  const held: string[] = [];
  const lowered = async (thread: HeldThread, level: FolderThreadAccess): Promise<boolean> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await deps.setLevel(
          attempt === 0 ? thread : (deps.thread(thread.threadId) ?? thread),
          level,
        );
        return true;
      } catch {
        // A version that moved between the read and the change is read again once.
      }
    }
    return false;
  };
  for (const started of deps.startedThreads()) {
    if (started.memberId !== memberId) continue;
    let thread: HeldThread | undefined;
    try {
      thread = deps.thread(started.threadId);
    } catch {
      thread = undefined;
    }
    if (thread === undefined) continue;
    const grantLevel = deps.grantLevel(memberId, thread.projectId);
    if (grantLevel !== undefined && folderThreadAccessWithin(thread.level, grantLevel)) continue;
    if (grantLevel === undefined || !(await lowered(thread, grantLevel))) {
      await deps.pauseQueue(thread).catch(() => undefined);
    }
    await deps.stop(thread).catch(() => undefined);
    held.push(thread.threadId);
  }
  return held;
}
