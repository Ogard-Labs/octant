import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { useEffect, useMemo } from "react";
import { executeMobileCodeOperation, type MobileRemoteTransport } from "@octant/client-runtime";
import {
  CodeEvidenceReference,
  decodeCodeOperationId,
  decodeHostAnswer,
  type CodeOperationResult,
} from "@octant/contracts";
import type { PendingRequest } from "@octant/contracts/pending-requests";
import {
  forgetSettledQuestionnaireDrafts,
  questionnaireDraftKey,
} from "../approvals/questionnaireDraft";
import {
  QuestionnaireCard,
  questionCardAnswerText,
  type QuestionCardAnswer,
} from "./QuestionnaireCard";
import { AskSlot } from "./AskSlot";
import { readThreadPendingRequests } from "./threadPendingRequests";
import { THREAD_ASKS_INTERVAL_MS, useThreadAsks } from "./useThreadAsks";
import { t } from "../language/translate";

/** A Chat or Code question the phone can answer in its thread. */
export type ThreadPendingQuestion = Extract<
  PendingRequest,
  {
    readonly mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout;
    readonly kind: "question";
  }
>;

/** The thread's waiting questions, and whether the host's list held all of them. */
export interface ThreadPendingQuestions {
  readonly questions: ReadonlyArray<ThreadPendingQuestion>;
  /**
   * The host cut its list short, so a question missing from it may still be
   * waiting: its unsent answer is kept.
   */
  readonly incomplete: boolean;
}

/**
 * The thread's waiting questions, read from the host's list of what this
 * device can answer, narrowed to this thread before the host's cap so many
 * requests elsewhere never hide them. A host from before that narrowing
 * refuses the query, and its whole list is read instead. Each item is decoded
 * on its own, so a kind a newer host adds never hides the rest. A secret
 * question is left to a surface with a masked field.
 */
export async function listThreadPendingQuestions(
  transport: MobileRemoteTransport,
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout,
  threadId: string,
): Promise<ThreadPendingQuestions> {
  const { requests, incomplete } = await readThreadPendingRequests(transport, threadId, mode);
  return questionsOf(requests, incomplete, mode, threadId);
}

/** The thread's waiting questions from a read of its asks. */
export function questionsOf(
  requests: ReadonlyArray<PendingRequest>,
  incomplete: boolean,
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout,
  threadId: string,
): ThreadPendingQuestions {
  const questions: ThreadPendingQuestion[] = [];
  for (const request of requests) {
    if (
      request.kind === "question" &&
      (request.mode === THREAD_ROUTE.text || request.mode === THREAD_ROUTE.checkout) &&
      request.mode === mode &&
      String(request.threadId) === threadId &&
      request.secret !== true
    ) {
      questions.push(request);
    }
  }
  return {
    questions: questions.sort((left, right) => left.requestedAt.localeCompare(right.requestedAt)),
    incomplete,
  };
}

function draftScope(transport: MobileRemoteTransport, mode: string, threadId: string): string {
  return questionnaireDraftKey(transport.hostId, mode, threadId);
}

function draftKeyOf(transport: MobileRemoteTransport, request: ThreadPendingQuestion): string {
  const scope = draftScope(transport, request.mode, String(request.threadId));
  return request.mode === THREAD_ROUTE.text
    ? questionnaireDraftKey(
        scope,
        String(request.answer.turnId),
        String(request.answer.attemptId),
        request.answer.requestId,
      )
    : questionnaireDraftKey(
        scope,
        String(request.answer.checkoutId),
        String(request.answer.requestId),
      );
}

async function refusalOf(response: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string" &&
      body.message.trim() !== ""
    ) {
      return body.message;
    }
  } catch {
    // The status alone says it was not taken.
  }
  return fallback;
}

/**
 * A refusal can come back as a turn state, not only as a failed operation: a
 * failed or interrupted turn, and a turn still running or waiting that names
 * why it did not take this answer (a harness question already settled, an
 * invalid set). An answer the turn took carries no failure.
 */
function codeRefusal(result: CodeOperationResult): string | undefined {
  if (result.kind === "operation-failed") return result.failure.message;
  if (result.kind !== "provider-turn-state") return undefined;
  if (result.failure !== undefined) return result.failure.message;
  return result.state === "failed"
    ? t("The answer was not delivered. The turn changed since it asked.")
    : undefined;
}

/**
 * Use the same commands as the desktop. A thread without a folder takes the
 * answer directly. With a checkout, stage the answer as evidence before
 * sending it to the provider. The host checks the device and the request
 * before the turn goes on.
 */
async function answerThreadQuestion(
  transport: MobileRemoteTransport,
  request: ThreadPendingQuestion,
  answer: QuestionCardAnswer,
): Promise<string | undefined> {
  const text = questionCardAnswerText(answer);
  if (request.mode === THREAD_ROUTE.text) {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path:
        answer.kind === "questionnaire" && answer.attachments?.length
          ? "/api/chat/question-files"
          : THREAD_COMMAND_PATH.text,
      body: serializeThreadCommand({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: request.answer.threadId,
        expectedVersion: request.answer.expectedVersion,
        turnId: request.answer.turnId,
        attemptId: request.answer.attemptId,
        requestId: request.answer.requestId,
        answer: text,
        ...(answer.kind === "questionnaire" && answer.attachments !== undefined
          ? { attachments: answer.attachments }
          : {}),
      }),
    });
    return response.ok ? undefined : refusalOf(response, t("The answer was refused."));
  }
  const staged = await transport.authenticatedFetch({
    method: "PUT",
    path: "/api/code/evidence",
    body: text,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      [THREAD_HEADERS.checkout.threadId]: String(request.answer.threadId),
    },
    contentType: "text/plain; charset=utf-8",
  });
  if (!staged.ok) return refusalOf(staged, t("The answer could not be staged on the host."));
  const evidence = decodeHostAnswer(CodeEvidenceReference)(await staged.json());
  const result = await executeMobileCodeOperation(transport, {
    kind: "answer-provider-input",
    operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
    threadId: request.answer.threadId,
    checkoutId: request.answer.checkoutId,
    requestId: request.answer.requestId,
    response: evidence,
  });
  return codeRefusal(result);
}

export interface PendingQuestionCardsProps {
  readonly transport: MobileRemoteTransport;
  readonly mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.checkout;
  readonly threadId: string;
  readonly harnessQuestionIds?: ReadonlyArray<string>;
  readonly watchingOnly?: boolean;
  readonly refreshIntervalMs?: number;
  /** Optional single requestId filter so coordinator pagers render one request at a time. */
  readonly onlyRequestId?: string;
  /** Called after a question answer attempt finishes so surrounding views refresh. */
  readonly onSettled?: () => void;
}

/**
 * A text or checkout thread's waiting question, one or a questionnaire, on the
 * shared question card beside the composer. The turn is held on it, so it is
 * read often while the screen is open.
 */
export function PendingQuestionCards(props: PendingQuestionCardsProps) {
  const resource = useThreadAsks(
    props.transport,
    props.mode,
    props.threadId,
    props.refreshIntervalMs ?? THREAD_ASKS_INTERVAL_MS,
  );
  const read = resource.value;
  const listed = useMemo(
    () =>
      read === undefined
        ? undefined
        : questionsOf(read.requests, read.incomplete, props.mode, props.threadId),
    [read, props.mode, props.threadId],
  );
  const questions = listed?.questions ?? [];
  // Only a whole list proves a question is no longer waiting.
  const complete = listed?.incomplete === false;
  const waitingKeys = questions.map((request) => draftKeyOf(props.transport, request)).join("\n");
  // A question no longer waiting takes its unsent answers with it.
  useEffect(() => {
    if (!complete) return;
    forgetSettledQuestionnaireDrafts(
      draftScope(props.transport, props.mode, props.threadId),
      waitingKeys === "" ? [] : waitingKeys.split("\n"),
    );
  }, [complete, waitingKeys, props.transport, props.mode, props.threadId]);

  const visibleQuestions =
    props.onlyRequestId === undefined
      ? questions
      : questions.filter((request) => String(request.answer.requestId) === props.onlyRequestId);

  return (
    <>
      {visibleQuestions.map((request) => {
        if (
          request.mode === THREAD_ROUTE.checkout &&
          props.harnessQuestionIds?.includes(String(request.answer.requestId))
        )
          return null;
        const key = draftKeyOf(props.transport, request);
        return (
          <AskSlot key={key} requestId={String(request.answer.requestId)}>
            <QuestionnaireCard
              ask={
                request.questionnaire === undefined
                  ? {
                      kind: "plain",
                      prompt: request.text,
                      options: request.options.map((option) => option.label),
                    }
                  : { kind: "questionnaire", questionnaire: request.questionnaire }
              }
              draftKey={key}
              fileContext={
                request.mode === THREAD_ROUTE.text && request.attachmentKinds !== undefined
                  ? {
                      threadId: String(request.threadId),
                      requestId: request.answer.requestId,
                      kinds: request.attachmentKinds,
                      imageMediaTypes: request.imageMediaTypes,
                    }
                  : undefined
              }
              onSend={async (answer) => {
                try {
                  return await answerThreadQuestion(props.transport, request, answer);
                } finally {
                  void resource.reload();
                  props.onSettled?.();
                }
              }}
              testID={`mobile-${request.mode}-question`}
              title={request.text}
              watchingOnly={props.watchingOnly === true}
            />
          </AskSlot>
        );
      })}
    </>
  );
}
