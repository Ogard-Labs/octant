import { isThreadPendingRequest } from "@octant/contracts";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type {
  ThreadPendingRequest,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { useCallback, useEffect, useRef, useState } from "react";

const NO_REQUESTS: ReadonlyArray<ThreadPendingRequest> = [];
const NO_WORKFLOW_QUESTIONS: ReadonlyArray<WorkflowQuestionPendingRequest> = [];

/**
 * The approvals and questions this window can answer, read on demand.
 *
 * Nothing here polls or runs on a timer: the caller asks for a read when a
 * surface opens. Starting a read empties the list, and a read that fails
 * leaves it empty, because a row that may already have been answered is worse
 * than a missing one: a stale row stays selectable and only earns a refusal.
 * A newer read replaces one still in flight, so a slow answer never
 * overwrites a fresh one.
 * `client` is undefined off a local host, where the list is never read.
 */
export function usePendingRequests(client: PendingRequestClient | undefined): {
  readonly requests: ReadonlyArray<ThreadPendingRequest>;
  readonly workflowQuestions: ReadonlyArray<WorkflowQuestionPendingRequest>;
  readonly refresh: () => void;
} {
  const [requests, setRequests] = useState<ReadonlyArray<ThreadPendingRequest>>(NO_REQUESTS);
  const [workflowQuestions, setWorkflowQuestions] =
    useState<ReadonlyArray<WorkflowQuestionPendingRequest>>(NO_WORKFLOW_QUESTIONS);
  const inFlight = useRef<AbortController | undefined>(undefined);

  const refresh = useCallback(() => {
    inFlight.current?.abort();
    if (client === undefined) {
      inFlight.current = undefined;
      setRequests(NO_REQUESTS);
      setWorkflowQuestions(NO_WORKFLOW_QUESTIONS);
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setRequests(NO_REQUESTS);
    setWorkflowQuestions(NO_WORKFLOW_QUESTIONS);
    client
      .list(controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setRequests(list.requests.filter(isThreadPendingRequest));
        setWorkflowQuestions(
          list.requests.filter(
            (request): request is WorkflowQuestionPendingRequest =>
              request.kind === "workflow-question",
          ),
        );
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRequests(NO_REQUESTS);
        setWorkflowQuestions(NO_WORKFLOW_QUESTIONS);
      });
  }, [client]);

  useEffect(() => () => inFlight.current?.abort(), []);

  return { requests, workflowQuestions, refresh };
}
