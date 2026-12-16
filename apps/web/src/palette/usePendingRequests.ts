import { isThreadPendingRequest } from "@octant/contracts";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type {
  ThreadPendingRequest,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NeedsYouWorkflowQuestions } from "./needsYouCommands";

const NO_REQUESTS: ReadonlyArray<ThreadPendingRequest> = [];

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
 * The code that words workflow questions loads only once one waits, and the
 * read is shown when it has, so the thread rows and the workflow rows of one
 * read appear together.
 */
export function usePendingRequests(client: PendingRequestClient | undefined): {
  readonly requests: ReadonlyArray<ThreadPendingRequest>;
  readonly workflowQuestions: NeedsYouWorkflowQuestions | undefined;
  readonly refresh: () => void;
} {
  const [requests, setRequests] = useState<ReadonlyArray<ThreadPendingRequest>>(NO_REQUESTS);
  const [workflowQuestions, setWorkflowQuestions] = useState<NeedsYouWorkflowQuestions>();
  const inFlight = useRef<AbortController | undefined>(undefined);

  const refresh = useCallback(() => {
    inFlight.current?.abort();
    if (client === undefined) {
      inFlight.current = undefined;
      setRequests(NO_REQUESTS);
      setWorkflowQuestions(undefined);
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setRequests(NO_REQUESTS);
    setWorkflowQuestions(undefined);
    client
      .list(controller.signal)
      .then(async (list) => {
        const questions = list.requests.filter(
          (request): request is WorkflowQuestionPendingRequest =>
            request.kind === "workflow-question",
        );
        const loaded =
          questions.length === 0
            ? undefined
            : await import("./workflowQuestionCommands").then(
                ({ workflowQuestionCommands }) => ({
                  questions,
                  commands: workflowQuestionCommands,
                }),
                // Thread rows still show when the workflow commands cannot load.
                () => undefined,
              );
        if (controller.signal.aborted) return;
        setRequests(list.requests.filter(isThreadPendingRequest));
        setWorkflowQuestions(loaded);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRequests(NO_REQUESTS);
        setWorkflowQuestions(undefined);
      });
  }, [client]);

  useEffect(() => () => inFlight.current?.abort(), []);

  return { requests, workflowQuestions, refresh };
}
