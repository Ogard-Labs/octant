import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  decodeMentionableThreadId,
  decodeSiblingThreadId,
  type ThreadWithCheckout,
  type SiblingThreadState,
  type WindowId,
} from "@octant/contracts";
import type { ThreadMentionDirectory } from "../folderless/threadMentionService";
import { boardRuntimeActivityFromWorks } from "../checkout/checkoutBoardService";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import type { SiblingThreadSnapshot, SiblingThreadSource } from "./siblingThreadTools";

/**
 * The host facts a checkout turn's threads tool reads. Every one is the
 * host's own record, never a renderer value: the persisted checkout threads, the
 * runtime work the board folds, the running turn's open approvals and
 * questions, the decision a finished turn closed with, and the `#thread`
 * mention read.
 */
export interface CheckoutSiblingThreadEvidence {
  /**
   * Every persisted checkout thread. A deleted thread's row is erased with it, and
   * a child run never has one, so neither can be listed or resolved.
   */
  readonly threads: () => ReadonlyArray<ThreadWithCheckout>;
  readonly thread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly runtimeWorks: (threadId: ThreadId) => ReadonlyArray<ProjectedCheckoutRuntimeWork>;
  /** Whether the thread's running turn holds an approval or a question the person has not answered. */
  readonly turnAwaitsPerson: (threadId: ThreadId) => boolean;
  /** Whether the thread's latest finished turn closed by asking the person to decide. */
  readonly decisionPending: (thread: ThreadWithCheckout) => boolean;
  /** The Code `#thread` mention read, which re-authorizes the window on every page. */
  readonly mentions: Pick<ThreadMentionDirectory, "readTranscript">;
}

/**
 * The sibling-threads source for one checkout turn, bound to the window the turn
 * runs for. A `read` shows exactly what a `#thread` mention of the same thread
 * from that window would, and nothing a mention from it would refuse.
 */
export function checkoutSiblingThreadSource(
  evidence: CheckoutSiblingThreadEvidence,
  windowId: WindowId,
): SiblingThreadSource {
  const snapshot = (thread: ThreadWithCheckout): SiblingThreadSnapshot => ({
    threadId: decodeSiblingThreadId(String(thread.id)),
    projectId: thread.projectId,
    mode: THREAD_ROUTE.checkout,
    closed: thread.lifecycle === "archived" || thread.completedAt !== undefined,
    title: thread.title,
    ...checkoutSiblingThreadState(thread, evidence),
  });
  return {
    thread: (threadId) => {
      const thread = evidence.thread(decodeThreadId(String(threadId)));
      return thread === undefined ? undefined : snapshot(thread);
    },
    projectThreads: (projectId) =>
      evidence
        .threads()
        .filter((thread) => String(thread.projectId) === String(projectId))
        .map(snapshot),
    readTranscript: async (threadId, options) =>
      await evidence.mentions.readTranscript(
        windowId,
        decodeMentionableThreadId(String(threadId)),
        options,
      ),
  };
}

/**
 * What a checkout thread is doing, from the same evidence that files it on the
 * Code board. A running turn or other running work is `working`; work owed by
 * the person (an unanswered approval or question, a step whose outcome is
 * unconfirmed or that waits on a decision, an interrupted last turn, or a
 * finished turn that asked the person to decide) is `waiting-for-person`;
 * anything else is `idle`.
 *
 * `stateChangedAt` is when the host last moved the work that decides the
 * state: the newest update among the latest provider turn and every other
 * runtime work record, or the thread's creation when it has never run. A turn
 * parked on an approval keeps its running record, so its time is when that
 * turn last moved, not when the question was asked.
 */
export function checkoutSiblingThreadState(
  thread: ThreadWithCheckout,
  evidence: Pick<
    CheckoutSiblingThreadEvidence,
    "runtimeWorks" | "turnAwaitsPerson" | "decisionPending"
  >,
): { readonly state: SiblingThreadState; readonly stateChangedAt: string } {
  const works = evidence.runtimeWorks(thread.id);
  const activity = boardRuntimeActivityFromWorks(works, {
    turnParkedOnPerson: evidence.turnAwaitsPerson(thread.id),
  });
  const state: SiblingThreadState = activity.executing
    ? "working"
    : activity.awaitingInput || activity.interrupted || evidence.decisionPending(thread)
      ? "waiting-for-person"
      : "idle";
  return { state, stateChangedAt: latestDecidingUpdate(works) ?? thread.createdAt };
}

/** The newest update among the records the board's fold lets speak. */
function latestDecidingUpdate(
  works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
): string | undefined {
  let latestTurn: ProjectedCheckoutRuntimeWork | undefined;
  for (const entry of works) {
    if (entry.work.kind !== "provider-turn") continue;
    if (latestTurn === undefined || entry.firstSequence > latestTurn.firstSequence) {
      latestTurn = entry;
    }
  }
  let latest: string | undefined;
  for (const entry of works) {
    if (entry.work.kind === "provider-turn" && entry !== latestTurn) continue;
    const at = entry.work.updatedAt;
    if (latest === undefined || Date.parse(at) > Date.parse(latest)) latest = at;
  }
  return latest;
}
