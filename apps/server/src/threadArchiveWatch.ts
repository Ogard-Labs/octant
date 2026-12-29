import type { AggregateReference, CommittedAppend } from "@octant/contracts";

/**
 * A checkout thread's `waiting` and `interrupted` are a turn's state after a
 * restart, not the thread leaving the lists, so only these count.
 */
const LEFT_THE_LISTS = new Set(["archived", "deleting", "deleted"]);

/** Whether a thread in this lifecycle has been archived or deleted. */
export function threadLeftTheLists(lifecycle: string): boolean {
  return LEFT_THE_LISTS.has(lifecycle);
}

/**
 * The threads a committed append archived or deleted, in any mode.
 *
 * An ask a thread's agent raised waits for the person with no expiry, and a
 * thread may be archived while its turn is still parked on that ask. The
 * journal is the one place every mode's archive passes through (a person's
 * Archive or a deletion), so the services that hold waiting
 * asks give them up from here rather than from each mode's command path.
 */
export function threadsArchivedBy(append: CommittedAppend): ReadonlyArray<string> {
  const threadIds = new Set<string>();
  for (const event of append.events) {
    if (event.eventName === "thread.text.deleted@1") {
      const deleted = event.payload as { readonly threadId?: unknown };
      if (typeof deleted.threadId === "string") threadIds.add(deleted.threadId);
      continue;
    }
    if (event.eventName !== "thread.updated@1") continue;
    const { thread } = event.payload as {
      readonly thread?: { readonly id?: unknown; readonly lifecycle?: unknown };
    };
    if (
      typeof thread?.id === "string" &&
      typeof thread.lifecycle === "string" &&
      LEFT_THE_LISTS.has(thread.lifecycle)
    ) {
      threadIds.add(thread.id);
    }
  }
  return [...threadIds];
}

/**
 * The text and folder threads a committed append archived, deleted or marked
 * Done. None of them takes a next request, so a summary written in the
 * background for one is dropped here rather than kept until a restart.
 */
export function threadsFinishedBy(append: CommittedAppend): ReadonlyArray<AggregateReference> {
  const finished = new Map<string, AggregateReference>();
  for (const event of append.events) {
    const aggregateType = String(event.aggregateType);
    if (aggregateType !== "thread.text" && aggregateType !== "thread.folder") continue;
    const ended =
      event.eventName === "thread.text.deleted@1" ||
      event.eventName === "thread.completion-confirmed@1" ||
      (event.eventName === "thread.updated@1" &&
        threadLeftTheLists(
          String(
            (event.payload as { readonly thread?: { readonly lifecycle?: unknown } }).thread
              ?.lifecycle,
          ),
        ));
    if (ended) {
      finished.set(`${aggregateType}\u0000${String(event.aggregateId)}`, {
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
      });
    }
  }
  return [...finished.values()];
}

/**
 * The threads a committed append marked Done (Work `thread.completion-confirmed@1`,
 * or Work/Code `thread.updated@1` recording `markedDoneAt`, `completedAt`, or
 * `completionConfirmed`).
 */
export function threadsMarkedDoneBy(append: CommittedAppend): ReadonlyArray<string> {
  const threadIds = new Set<string>();
  for (const event of append.events) {
    if (event.eventName === "thread.completion-confirmed@1") {
      const payload = event.payload as { readonly thread?: { readonly id?: unknown } };
      threadIds.add(
        typeof payload.thread?.id === "string" ? payload.thread.id : String(event.aggregateId),
      );
      continue;
    }
    if (event.eventName !== "thread.updated@1") continue;
    const { thread } = event.payload as {
      readonly thread?: {
        readonly id?: unknown;
        readonly markedDoneAt?: unknown;
        readonly completedAt?: unknown;
        readonly completionConfirmed?: unknown;
      };
    };
    if (
      typeof thread?.id === "string" &&
      (thread.markedDoneAt !== undefined ||
        thread.completedAt !== undefined ||
        thread.completionConfirmed === true)
    ) {
      threadIds.add(thread.id);
    }
  }
  return [...threadIds];
}
