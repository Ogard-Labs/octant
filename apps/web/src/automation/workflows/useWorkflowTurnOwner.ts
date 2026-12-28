import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useState } from "react";
import {
  useWorkflowRunsAccess,
  type WorkflowTurnIdentity,
  type WorkflowTurnOwnerRead,
} from "./workflowRunsAccess";

const UNKNOWN: WorkflowTurnOwnerRead = { status: "unknown" };
const LOADING: WorkflowTurnOwnerRead = { status: "loading" };

const identityKey = (turn: WorkflowTurnIdentity): string =>
  turn.mode === THREAD_ROUTE.folder
    ? `thread.folder:${turn.threadId}:${turn.turnId}`
    : `thread.checkout:${turn.threadId}:${turn.operationId}`;

/**
 * Whether a workflow run owns the turn a thread shows. It reads once per turn
 * identity, aborting a read the thread has moved past, and is `unknown`
 * without a turn to ask about or an access to ask through, so the thread keeps
 * its own controls. `loading` lasts until the host answers: a surface that
 * would offer a resume waits for it.
 */
export function useWorkflowTurnOwner(
  turn: WorkflowTurnIdentity | undefined,
): WorkflowTurnOwnerRead {
  const access = useWorkflowRunsAccess();
  const key = turn === undefined ? undefined : identityKey(turn);
  const [read, setRead] = useState<{
    readonly key: string;
    readonly value: WorkflowTurnOwnerRead;
  }>();
  useEffect(() => {
    if (access === undefined || turn === undefined || key === undefined) return;
    const controller = new AbortController();
    void access.readTurnOwner(turn, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setRead({ key, value });
      },
      () => {
        if (!controller.signal.aborted) setRead({ key, value: UNKNOWN });
      },
    );
    return () => controller.abort();
    // The turn object is rebuilt each render; its identity is the key.
  }, [access, key]);
  if (access === undefined || key === undefined) return UNKNOWN;
  return read?.key === key ? read.value : LOADING;
}
