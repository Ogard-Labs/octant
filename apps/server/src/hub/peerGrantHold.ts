// Holding the threads another member's agents started here to that member's
// grant as it now stands, once the person lowers it.

import type { ProjectId, WorkAccess } from "@octant/contracts";
import { workAccessWithin } from "@octant/domain";

/** A Work or Code thread here, as the hold reads it. */
export interface HeldThread {
  readonly threadId: string;
  readonly mode: "work" | "code";
  readonly projectId: ProjectId;
  readonly level: WorkAccess;
}

export interface PeerGrantHoldDependencies {
  /** The threads members' agents started here, newest first. */
  readonly startedThreads: () => ReadonlyArray<{
    readonly threadId: string;
    readonly memberId: string;
  }>;
  readonly thread: (threadId: string) => HeldThread | undefined;
  /** The grant's level for that member in a Project now, or undefined where it names none. */
  readonly grantLevel: (memberId: string, projectId: ProjectId) => WorkAccess | undefined;
  /** The same level change a person's own choice on the thread makes. */
  readonly setLevel: (thread: HeldThread, level: WorkAccess) => Promise<void>;
  /** Stops the thread's running turn, if any, and every child run it started. */
  readonly stop: (thread: HeldThread) => Promise<void>;
}

/**
 * After a person lowers a member's grant, nothing that member's agents started
 * here runs above it: each such thread above the grant's level for its
 * Project is set to that level at once, and then any turn running on it is
 * stopped, because a turn keeps the level it started with. The level changes
 * first, so a queued send that starts when the turn stops runs at the new
 * level. A thread the grant no longer names is left as it is; every action it
 * takes is refused by the grant check. One thread that cannot be lowered now
 * does not stop the rest; its next action is still held by the level check.
 */
export async function holdMemberThreadsToGrant(
  deps: PeerGrantHoldDependencies,
  memberId: string,
): Promise<ReadonlyArray<string>> {
  const lowered: string[] = [];
  for (const started of deps.startedThreads()) {
    if (started.memberId !== memberId) continue;
    try {
      const thread = deps.thread(started.threadId);
      if (thread === undefined) continue;
      const grantLevel = deps.grantLevel(memberId, thread.projectId);
      if (grantLevel === undefined || workAccessWithin(thread.level, grantLevel)) continue;
      await deps.setLevel(thread, grantLevel);
      await deps.stop(thread);
      lowered.push(thread.threadId);
    } catch {
      continue;
    }
  }
  return lowered;
}
