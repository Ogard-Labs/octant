import {
  decodeDelegationPendingRequest,
  type EventActor,
  type NativeHarnessSessionView,
} from "@octant/contracts";
import { modeText } from "../agentRun/childPendingRequests";
import type { NativeHarnessQuestionStore } from "../harness/nativeHarnessQuestions";
import type { DelegatedThreadRequests } from "./peerDelegationService";

/**
 * What a delegated thread waits on its person for, as the member that started
 * it may learn and answer. Only the thread's own requests count: a request of
 * a helper the thread started stays with this host's person. A question's
 * words pass through the same mode redaction a parent agent reads here, and
 * an approval or a secret question carries none. Only a pending, non-secret
 * question takes an answer; an approval is never one.
 */
export function createDelegatedThreadRequests(sources: {
  readonly approvals: {
    readonly waiting: () => ReadonlyArray<{
      readonly threadId: string;
      readonly approvalId: string;
    }>;
  };
  readonly questions: Pick<NativeHarnessQuestionStore, "waiting" | "answer">;
  readonly readSession: (threadId: string) => NativeHarnessSessionView | undefined;
}): DelegatedThreadRequests {
  const ownQuestion = (threadId: string, questionId: string) =>
    sources
      .readSession(threadId)
      ?.questions.find(
        (question) =>
          String(question.id) === questionId &&
          question.status === "pending" &&
          question.source === undefined,
      );
  return {
    pending: (threadId) => {
      const view = sources.readSession(threadId);
      if (view === undefined) return undefined;
      const mode = view.session.mode === "work" ? "work" : "code";
      const waits = [
        ...sources.approvals
          .waiting()
          .filter((wait) => wait.threadId === threadId)
          .flatMap((wait) => {
            const item = view.approvals?.find(
              (entry) =>
                String(entry.id) === wait.approvalId &&
                entry.status === "pending" &&
                entry.source === undefined,
            );
            return item === undefined
              ? []
              : [
                  {
                    askedAt: item.askedAt,
                    request: { kind: "approval", requestId: wait.approvalId },
                  },
                ];
          }),
        ...sources.questions
          .waiting()
          .filter((wait) => wait.threadId === threadId)
          .flatMap((wait) => {
            const item = ownQuestion(threadId, wait.questionId);
            if (item === undefined) return [];
            const request =
              item.secret === true
                ? { kind: "question", requestId: wait.questionId, secret: true }
                : {
                    kind: "question",
                    requestId: wait.questionId,
                    prompt: modeText(mode, "question", item.prompt) ?? "Input requested",
                    options: item.options.flatMap(
                      (option) => modeText(mode, "question", option) ?? [],
                    ),
                  };
            return [{ askedAt: item.askedAt, request }];
          }),
      ].sort((left, right) => left.askedAt.localeCompare(right.askedAt));
      const first = waits[0];
      if (first === undefined) return undefined;
      try {
        return decodeDelegationPendingRequest(first.request);
      } catch {
        // A request this member cannot describe within the wire bounds is
        // reported as waiting on a person here, with nothing to answer.
        return undefined;
      }
    },
    answer: (threadId: string, questionId: string, answer: string, actor: EventActor) => {
      const item = ownQuestion(threadId, questionId);
      if (item === undefined) return "request-not-found";
      if (item.secret === true) return "secret-question-forbidden";
      const outcome = sources.questions.answer(threadId, questionId, answer, actor);
      return outcome === "answered" || outcome === "invalid-answer" ? outcome : "request-not-found";
    },
  };
}
