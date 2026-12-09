import { Schema } from "effect";
import {
  decodeDelegationPendingRequest,
  DelegationPendingRequest,
  MAX_DELEGATION_PENDING_REQUEST_BYTES,
  type EventActor,
  type NativeHarnessSessionView,
} from "@octant/contracts";
import { modeQuestionnaire, modeText } from "../agentRun/childPendingRequests";
import type { NativeHarnessQuestionStore } from "../harness/nativeHarnessQuestions";
import type { DelegatedThreadRequests } from "./peerDelegationService";

/**
 * What a delegated thread waits on its person for, as the member that started
 * it may learn and answer. Only the thread's own requests count: a request of
 * a helper the thread started stays with this host's person. A question's
 * words pass through the same mode redaction a parent agent reads here, and
 * an approval or a secret question carries none. Only a pending, non-secret
 * question takes an answer; an approval is never one. Nothing counts once the
 * person here has started a newer turn on the thread: its questions are theirs.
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
  /** The thread's newest turn, which must be the delegated one. */
  readonly newestTurn: (threadId: string) => string | undefined;
}): DelegatedThreadRequests {
  const isDelegatedTurn = (threadId: string, turnId: string) =>
    sources.newestTurn(threadId) === turnId;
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
    pending: (threadId, turnId) => {
      if (!isDelegatedTurn(threadId, turnId)) return undefined;
      const view = sources.readSession(threadId);
      if (view === undefined) return undefined;
      const mode = view.session.mode === "work" ? "work" : "code";
      /** A request, and a smaller form to send when it does not fit the wire. */
      type Wait = {
        readonly askedAt: string;
        readonly request: unknown;
        readonly fallback?: unknown;
      };
      const waits: Array<Wait> = [
        ...sources.approvals
          .waiting()
          .filter((wait) => wait.threadId === threadId)
          .flatMap((wait): ReadonlyArray<Wait> => {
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
          .flatMap((wait): ReadonlyArray<Wait> => {
            const item = ownQuestion(threadId, wait.questionId);
            if (item === undefined) return [];
            if (item.secret === true)
              return [
                {
                  askedAt: item.askedAt,
                  request: { kind: "question", requestId: wait.questionId, secret: true },
                },
              ];
            return [{ askedAt: item.askedAt, ...describedQuestion(mode, wait.questionId, item) }];
          }),
      ].sort((left, right) => left.askedAt.localeCompare(right.askedAt));
      if (waits.length === 0) return undefined;
      // A request this member cannot describe within the wire bounds, its
      // schema or its encoded size, gives way to the next one that fits; when
      // none fits the sender still learns a person is waited on, with nothing
      // to answer.
      for (const wait of waits) {
        for (const request of wait.fallback === undefined
          ? [wait.request]
          : [wait.request, wait.fallback]) {
          if (!fitsWire(request)) continue;
          return decodeDelegationPendingRequest(request);
        }
      }
      return "undescribed";
    },
    answer: (
      threadId: string,
      turnId: string,
      questionId: string,
      answer: string,
      actor: EventActor,
    ) => {
      if (!isDelegatedTurn(threadId, turnId)) return "request-not-found";
      // A question still journaled as pending whose waiter is gone (this
      // member restarted) can take no answer.
      if (
        !sources.questions
          .waiting()
          .some((wait) => wait.threadId === threadId && wait.questionId === questionId)
      )
        return "request-not-found";
      const item = ownQuestion(threadId, questionId);
      if (item === undefined) return "request-not-found";
      if (item.secret === true) return "secret-question-forbidden";
      // A set the sender was never shown, because the mode cannot show it or
      // the wire cannot carry it, is its person's here alone, as a local
      // helper's withheld set is, whatever ids the sender guessed.
      const view = sources.readSession(threadId);
      const described = describedQuestion(
        view?.session.mode === "work" ? "work" : "code",
        questionId,
        item,
      );
      const setShown =
        fitsWire(described.request) &&
        typeof described.request === "object" &&
        described.request !== null &&
        "questionnaire" in described.request;
      if (item.questionnaire !== undefined && !setShown) return "question-set-withheld";
      const outcome = sources.questions.answer(threadId, questionId, answer, actor);
      return outcome === "answered" || outcome === "invalid-answer" ? outcome : "request-not-found";
    },
  };
}

const isPendingRequest = Schema.is(DelegationPendingRequest);

/** Whether a description decodes and fits the read route's response once encoded. */
function fitsWire(request: unknown): boolean {
  return (
    isPendingRequest(request) &&
    Buffer.byteLength(JSON.stringify(request), "utf8") <= MAX_DELEGATION_PENDING_REQUEST_BYTES
  );
}

type OwnQuestion = NonNullable<NativeHarnessSessionView["questions"]>[number];

/**
 * A question as it goes to the sender, and a smaller form for when it does not
 * fit the wire. A question set goes as the mode shows it, so the sender's agent
 * answers it as it would here; one the mode cannot show, or the wire cannot
 * carry, is named as withheld for this person to answer.
 */
function describedQuestion(
  mode: "work" | "code",
  questionId: string,
  item: OwnQuestion,
): { readonly request: unknown; readonly fallback?: unknown } {
  const words = {
    kind: "question",
    requestId: questionId,
    prompt: modeText(mode, "question", item.prompt) ?? "Input requested",
    options: item.options.flatMap((option) => modeText(mode, "question", option) ?? []),
  };
  if (item.questionnaire === undefined) return { request: words };
  const questionnaire = modeQuestionnaire(mode, item.questionnaire);
  const withheld = { ...words, questionSetWithheld: true };
  return {
    request: questionnaire === undefined ? withheld : { ...words, questionnaire },
    fallback: withheld,
  };
}
