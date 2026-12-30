import { decodeThreadId } from "@octant/contracts/thread-id";
import type { CheckoutThreadRestOutcome } from "../checkout/useCheckoutThreadController";
import type { ThreadCoordinatorActions } from "../projects/ThreadRowMenu";
import { couldNot } from "../shell/windowNotice";
import type { ShellActions } from "./shellActions";
import { AUTO_SETTLE_ACT } from "./threadRestRowActions";

/** What a refused choice from a thread's menu says it could not do. */
export const WAKE_ACT = "change when the thread wakes";
export const RESTART_ACT = "change what happens after a restart";

/**
 * Make coordinator, Stop coordinating, and both wake switches for a Code
 * thread's menus. The sidebar row menu and the thread pane's header menu use
 * these same handlers, so a host refusal (a worker, a fifth coordinator, a
 * window that is not local) reaches the person the same way from either.
 */
export function checkoutThreadCoordinatorActions(
  actions: Pick<
    ShellActions,
    | "setCheckoutThreadCoordinator"
    | "editCheckoutThreadCoordinatorBounds"
    | "editCheckoutThreadCoordinatorPlaces"
    | "reviewCheckoutThreadDirection"
    | "handBackCheckoutThreads"
    | "setCheckoutThreadCoordinatorWake"
    | "setCheckoutThreadMessageWake"
    | "setCheckoutThreadRestartContinuation"
    | "setCheckoutThreadAutoSettle"
    | "setWindowNotice"
  >,
): Required<ThreadCoordinatorActions> {
  const noteRefusal =
    (act: string) =>
    (outcome: CheckoutThreadRestOutcome): void => {
      if (outcome.status === "refused") actions.setWindowNotice(couldNot(act, outcome.message));
    };
  return {
    onSetCoordinator: (threadId, coordinator, workerLevel) =>
      void actions
        .setCheckoutThreadCoordinator(decodeThreadId(threadId), coordinator, workerLevel)
        .then(noteRefusal(coordinator ? "make the thread a coordinator" : "stop coordinating")),
    onEditCoordinatorBounds: (threadId) =>
      actions.editCheckoutThreadCoordinatorBounds(decodeThreadId(threadId)),
    onEditCoordinatorPlaces: (threadId) =>
      actions.editCheckoutThreadCoordinatorPlaces(decodeThreadId(threadId)),
    onCoordinateThreads: (threadIds, coordinatorId) =>
      actions.reviewCheckoutThreadDirection({
        threadIds: threadIds.map((id) => decodeThreadId(id)),
        ...(coordinatorId === undefined ? {} : { coordinatorId: decodeThreadId(coordinatorId) }),
      }),
    onHandBackThreads: (threadIds) =>
      actions.handBackCheckoutThreads(threadIds.map((id) => decodeThreadId(id))),
    onSetMessageWake: (threadId, wake) =>
      void actions
        .setCheckoutThreadMessageWake(decodeThreadId(threadId), wake)
        .then(noteRefusal(WAKE_ACT)),
    onSetCoordinatorWake: (threadId, wake) =>
      void actions
        .setCheckoutThreadCoordinatorWake(decodeThreadId(threadId), wake)
        .then(noteRefusal(WAKE_ACT)),
    onSetAutoSettle: (threadId, autoSettle) =>
      void actions
        .setCheckoutThreadAutoSettle(decodeThreadId(threadId), autoSettle)
        .then(noteRefusal(AUTO_SETTLE_ACT)),
    onSetRestartContinuation: (threadId, continueAfterRestart) =>
      void actions
        .setCheckoutThreadRestartContinuation(decodeThreadId(threadId), continueAfterRestart)
        .then(noteRefusal(RESTART_ACT)),
  };
}
