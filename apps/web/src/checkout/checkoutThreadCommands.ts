import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type {
  CoordinatorBounds,
  CoordinatorChange,
  CoordinatorChoices,
  CoordinatorDoneWhen,
  CoordinatorPlaces,
  CoordinatorWorkerLevel,
  UtcTimestamp,
  AggregateVersion,
} from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeCheckTarget,
  CheckoutThreadCommand,
  CheckoutThreadFailure,
  ThreadWithCheckout,
} from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import { reopenMayMarkSettleUndo } from "@octant/domain/thread-completion-policy";

export function findThreadWithCheckout(
  threads: ReadonlyArray<ThreadWithCheckout> | undefined,
  threadId: ThreadId,
): ThreadWithCheckout | undefined {
  return threads?.find((thread) => String(thread.id) === String(threadId));
}

/**
 * A window changes only the threads of the Projects it shows. The sidebar lists
 * every Project's, so this says how to bring the thread's Project into reach.
 */
export const OUTSIDE_WINDOW_WORDS =
  "This window isn’t showing the thread’s Project. Open the thread, then try again.";

/** What a row says when the host refused its change. */
export function restRefusalWords(
  command: CheckoutThreadCommand,
  failure: Pick<CheckoutThreadFailure, "category" | "message"> | undefined,
): string {
  // Waiting for checks asks for a person as well, and the host says so itself.
  if (
    failure?.category === "unauthorized" &&
    command.kind !== THREAD_COMMAND.checkout.snoozeUntilChecks
  ) {
    return OUTSIDE_WINDOW_WORDS;
  }
  return failure?.message ?? "This computer could not change this thread.";
}

export function renameCheckoutThread(
  thread: ThreadWithCheckout,
  title: string,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.rename,
    threadId: thread.id,
    expectedVersion: thread.version,
    title: title as never,
  };
}

export function moveCheckoutThread(
  thread: ThreadWithCheckout,
  projectId: ProjectId,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.move,
    threadId: thread.id,
    expectedVersion: thread.version,
    projectId,
  };
}

export function pinCheckoutThread(
  thread: ThreadWithCheckout,
  pinned: boolean,
  expectedVersion = thread.version,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.pin,
    threadId: thread.id,
    expectedVersion,
    pinned,
  };
}

export function archiveCheckoutThread(thread: ThreadWithCheckout): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.changeLifecycle,
    threadId: thread.id,
    expectedVersion: thread.version,
    lifecycle: "archived",
  };
}

/** Restore: Archive's own command with `active`, which the host admits where it admits Archive. */
export function restoreCheckoutThread(thread: ThreadWithCheckout): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.changeLifecycle,
    threadId: thread.id,
    expectedVersion: thread.version,
    lifecycle: "active",
  };
}

export function completeCheckoutThread(
  thread: ThreadWithCheckout,
  expectedVersion = thread.version,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.complete,
    threadId: thread.id,
    expectedVersion,
  };
}

/**
 * `undoesSettle` marks the Undo of a Settle, which leaves the row's age as it
 * was. It is sent only when the thread carries the host's record of that
 * Settle: a host that predates the mark records none and refuses the field.
 */
export function reopenCheckoutThread(
  thread: ThreadWithCheckout,
  options: {
    readonly undoesSettle?: true;
    readonly expectedVersion?: AggregateVersion;
  } = {},
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.reopen,
    threadId: thread.id,
    expectedVersion: options.expectedVersion ?? thread.version,
    ...(options.undoesSettle === true && reopenMayMarkSettleUndo(thread)
      ? { undoesSettle: true }
      : {}),
  };
}

/** Undo a legacy Done thread's Reopen at the version the host just accepted. */
export function restoreCheckoutThreadDoneMark(
  thread: ThreadWithCheckout,
  expectedVersion = thread.version,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.markDone,
    threadId: thread.id,
    expectedVersion,
  };
}

interface NamedPullRequest {
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly number: number;
}

function pullRequestLinkCommand(
  kind:
    | typeof THREAD_COMMAND.checkout.linkPullRequest
    | typeof THREAD_COMMAND.checkout.unlinkPullRequest,
  thread: ThreadWithCheckout,
  pullRequest: NamedPullRequest,
): CheckoutThreadCommand {
  return {
    kind,
    threadId: thread.id,
    expectedVersion: thread.version,
    owner: pullRequest.repositoryOwner,
    repository: pullRequest.repositoryName,
    number: pullRequest.number,
  };
}

/** The person's link of one pull request to the thread, which lists it as one it read. */
export function linkThreadPullRequest(
  thread: ThreadWithCheckout,
  pullRequest: NamedPullRequest,
): CheckoutThreadCommand {
  return pullRequestLinkCommand(THREAD_COMMAND.checkout.linkPullRequest, thread, pullRequest);
}

/**
 * The person's unlink of one pull request from the thread: the thread stops
 * listing it and stops being one of its linked threads until it touches the
 * pull request again.
 */
export function unlinkThreadPullRequest(
  thread: ThreadWithCheckout,
  pullRequest: NamedPullRequest,
): CheckoutThreadCommand {
  return pullRequestLinkCommand(THREAD_COMMAND.checkout.unlinkPullRequest, thread, pullRequest);
}

/** Read together so a chooser cannot replace a newer decision from another window. */
export interface CodeCheckChoice {
  readonly target: CodeCheckTarget;
  readonly expectedVersion: AggregateVersion;
}

export function snoozeCheckoutThread(
  thread: ThreadWithCheckout,
  until: UtcTimestamp,
  expectedVersion = thread.version,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.snooze,
    threadId: thread.id,
    expectedVersion,
    until,
  };
}

export function snoozeCheckoutThreadUntilChecks(
  thread: ThreadWithCheckout,
  target: CodeCheckTarget,
  expectedVersion = thread.version,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.snoozeUntilChecks,
    threadId: thread.id,
    expectedVersion,
    target,
  };
}

export function wakeCheckoutThread(
  thread: ThreadWithCheckout,
  expectedVersion = thread.version,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.wake,
    threadId: thread.id,
    expectedVersion,
  };
}

/**
 * Make coordinator and Stop coordinating; the host refuses it for a worker.
 * A worker level fixes every worker's level and is accepted only while making.
 */
export function setCheckoutThreadCoordinator(
  thread: ThreadWithCheckout,
  coordinator: boolean,
  workerLevel?: CoordinatorWorkerLevel,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setCoordinator,
    threadId: thread.id,
    expectedVersion: thread.version,
    coordinator,
    ...(workerLevel === undefined ? {} : { workerLevel }),
  };
}

/** A coordinator's wake, round and start bounds; a bound left out returns to its default. */
export function setCheckoutThreadCoordinatorBounds(
  thread: ThreadWithCheckout,
  bounds: CoordinatorBounds,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setCoordinatorBounds,
    threadId: thread.id,
    expectedVersion: thread.version,
    bounds,
  };
}

/** Where a coordinator may start workers beside its home Project. */
export function setCheckoutThreadCoordinatorScope(
  thread: ThreadWithCheckout,
  places: CoordinatorPlaces,
  previewDigest?: string,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setCoordinatorScope,
    threadId: thread.id,
    expectedVersion: thread.version,
    places,
    ...(previewDigest === undefined ? {} : { previewDigest }),
  };
}

/** Asks what a change to a coordinator reaches. It changes nothing. */
export function previewCheckoutThreadCoordinatorChange(
  thread: ThreadWithCheckout,
  change: CoordinatorChange,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.previewCoordinatorChange,
    threadId: thread.id,
    expectedVersion: thread.version,
    change,
  };
}

/**
 * A coordinator's own models per role, Review flows choice and default flow.
 * The choices replace the stored ones; a part left out returns to the Project's.
 */
export function setCheckoutThreadCoordinatorChoices(
  thread: ThreadWithCheckout,
  choices: CoordinatorChoices,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setCoordinatorChoices,
    threadId: thread.id,
    expectedVersion: thread.version,
    choices,
  };
}

/** A coordinator's host-checked done-when condition; absent clears it. */
export function setCheckoutThreadCoordinatorDoneWhen(
  thread: ThreadWithCheckout,
  doneWhen: CoordinatorDoneWhen | undefined,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
    threadId: thread.id,
    expectedVersion: thread.version,
    ...(doneWhen === undefined ? {} : { doneWhen }),
  };
}

/** The thread's Wake when a message arrives switch. */
export function setCheckoutThreadMessageWake(
  thread: ThreadWithCheckout,
  wake: boolean,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setMessageWake,
    threadId: thread.id,
    expectedVersion: thread.version,
    wake,
  };
}

/** Whether the host may settle this thread on its own; Default lifts Never. */
export function setCheckoutThreadAutoSettle(
  thread: ThreadWithCheckout,
  autoSettle: "default" | "never",
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setAutoSettle,
    threadId: thread.id,
    expectedVersion: thread.version,
    autoSettle,
  };
}

/** The thread's Continue after restart switch. */
export function setCheckoutThreadRestartContinuation(
  thread: ThreadWithCheckout,
  continueAfterRestart: boolean,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setRestartContinuation,
    threadId: thread.id,
    expectedVersion: thread.version,
    continueAfterRestart,
  };
}

/** Asks what putting these threads under the coordinator would do. It changes nothing. */
export function previewCheckoutThreadDirection(
  coordinator: ThreadWithCheckout,
  threadIds: ReadonlyArray<ThreadId>,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.previewDirection,
    threadId: coordinator.id,
    expectedVersion: coordinator.version,
    threadIds,
  };
}

/** Coordinate: all of these threads as the person reviewed them, or none. */
export function directCheckoutThreads(
  coordinator: Pick<ThreadWithCheckout, "id" | "version">,
  threads: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly expectedVersion: AggregateVersion;
  }>,
  wake: boolean,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.directThreads,
    threadId: coordinator.id,
    expectedVersion: coordinator.version,
    threads,
    wake,
  };
}

/** Hand back: ends the direction of this thread. */
export function handBackCheckoutThread(thread: ThreadWithCheckout): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.handBack,
    threadId: thread.id,
    expectedVersion: thread.version,
  };
}

/** Wake for coordinator on a worker, and Wake automatically on a thread a person put there. */
export function setCheckoutThreadCoordinatorWake(
  thread: ThreadWithCheckout,
  wake: boolean,
): CheckoutThreadCommand {
  return {
    kind: THREAD_COMMAND.checkout.setCoordinatorWake,
    threadId: thread.id,
    expectedVersion: thread.version,
    wake,
  };
}
