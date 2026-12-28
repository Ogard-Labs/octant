import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  THREAD_RETENTION_EVENT_NAMES,
  type ThreadWithCheckout,
  type Project,
  type ProjectId,
} from "@octant/contracts";
import type { OutlivingSessions } from "../providers/outlivingSessions";
import { checkoutSessionKey, checkoutSessionTerms } from "./codeOperationRuntime";

interface CommittedEvent {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventName: string;
  readonly payload: unknown;
}

export interface CheckoutKeptSessionReads {
  readonly keeper: Pick<OutlivingSessions, "stopThreadIfChanged" | "keptKeys">;
  /** The checkout thread as committed: the checkout projection is applied inside the append. */
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  /** The Project as committed: the Project projection is applied inside the append. */
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  /** Resolves effective per-thread extra bound roots (linked worktrees for worktree sets). */
  readonly resolveExtraFolders?: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
}

/**
 * Stops each kept checkout session whose thread or Project a committed append
 * changed so that it would now start a session on other terms, reach a folder
 * the Project no longer grants, or run no turn at all.
 *
 * Both reads are current when the journal tells its listeners: the checkout and
 * Project projections are registered with the journal and applied inside the
 * append's transaction. A Project change (an extra folder removed, a relink,
 * an archive) touches no thread, so every kept session of that Project is
 * judged again; any change to the folders a session was granted stops it,
 * since the next turn would replace a session acquired for other folders
 * anyway.
 */
export async function stopKeptSessionsOfChangedCheckoutThreads(
  append: { readonly events: ReadonlyArray<CommittedEvent> },
  reads: CheckoutKeptSessionReads,
): Promise<void> {
  const threadIds = new Set<string>();
  const purged = new Set<string>();
  const changedProjects = new Set<string>();
  for (const event of append.events) {
    if (event.aggregateType === "thread.checkout") threadIds.add(event.aggregateId);
    else if (event.aggregateType === "project") changedProjects.add(event.aggregateId);
    else if (event.eventName === THREAD_RETENTION_EVENT_NAMES.threadPurged) {
      const payload = event.payload as { readonly mode?: unknown; readonly threadId?: unknown };
      if (payload.mode === THREAD_ROUTE.checkout && typeof payload.threadId === "string")
        purged.add(payload.threadId);
    }
  }
  if (changedProjects.size > 0) {
    for (const key of reads.keeper.keptKeys()) {
      if (key.startsWith(THREAD_PROTOCOL.checkoutSessionPrefix))
        threadIds.add(key.slice(THREAD_PROTOCOL.checkoutSessionPrefix.length));
    }
  }
  for (const threadId of new Set([...threadIds, ...purged])) {
    let id: ThreadId;
    try {
      id = decodeThreadId(threadId);
    } catch {
      continue;
    }
    const thread = purged.has(threadId) ? undefined : reads.readThread(id);
    // A session kept for a thread of another Project is not judged again for
    // a change to this one.
    if (
      thread !== undefined &&
      changedProjects.size > 0 &&
      !changedProjects.has(String(thread.projectId)) &&
      !append.events.some(
        (event) => event.aggregateType === "thread.checkout" && event.aggregateId === threadId,
      )
    )
      continue;
    const resolvedExtraFolders =
      thread === undefined || reads.resolveExtraFolders === undefined
        ? undefined
        : await reads.resolveExtraFolders(thread);
    await reads.keeper.stopThreadIfChanged(checkoutSessionKey(id), {
      terms:
        thread === undefined
          ? undefined
          : checkoutSessionTerms(thread, reads.readProject(thread.projectId), resolvedExtraFolders),
    });
  }
}
