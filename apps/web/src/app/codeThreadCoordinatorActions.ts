import { decodeCodeThreadId } from "@octant/contracts/code";
import type { CodeThreadRestOutcome } from "../code/useCodeController";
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
export function codeThreadCoordinatorActions(
  actions: Pick<
    ShellActions,
    | "setCodeThreadCoordinator"
    | "editCodeThreadCoordinatorBounds"
    | "setCodeThreadCoordinatorWake"
    | "setCodeThreadMessageWake"
    | "setCodeThreadRestartContinuation"
    | "setCodeThreadAutoSettle"
    | "setWindowNotice"
  >,
): Required<ThreadCoordinatorActions> {
  const noteRefusal =
    (act: string) =>
    (outcome: CodeThreadRestOutcome): void => {
      if (outcome.status === "refused") actions.setWindowNotice(couldNot(act, outcome.message));
    };
  return {
    onSetCoordinator: (threadId, coordinator, workerLevel) =>
      void actions
        .setCodeThreadCoordinator(decodeCodeThreadId(threadId), coordinator, workerLevel)
        .then(noteRefusal(coordinator ? "make the thread a coordinator" : "stop coordinating")),
    onEditCoordinatorBounds: (threadId) =>
      actions.editCodeThreadCoordinatorBounds(decodeCodeThreadId(threadId)),
    onSetMessageWake: (threadId, wake) =>
      void actions
        .setCodeThreadMessageWake(decodeCodeThreadId(threadId), wake)
        .then(noteRefusal(WAKE_ACT)),
    onSetCoordinatorWake: (threadId, wake) =>
      void actions
        .setCodeThreadCoordinatorWake(decodeCodeThreadId(threadId), wake)
        .then(noteRefusal(WAKE_ACT)),
    onSetAutoSettle: (threadId, autoSettle) =>
      void actions
        .setCodeThreadAutoSettle(decodeCodeThreadId(threadId), autoSettle)
        .then(noteRefusal(AUTO_SETTLE_ACT)),
    onSetRestartContinuation: (threadId, continueAfterRestart) =>
      void actions
        .setCodeThreadRestartContinuation(decodeCodeThreadId(threadId), continueAfterRestart)
        .then(noteRefusal(RESTART_ACT)),
  };
}
