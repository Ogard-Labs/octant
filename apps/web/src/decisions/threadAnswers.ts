import type {
  FolderlessThreadView,
  NativeHarnessSessionView,
  Questionnaire,
} from "@octant/contracts";
import { nativeHarnessApprovalLine, validateQuestionnaireAnswer } from "@octant/domain";

/** Something the thread asked and what the person answered, as the host keeps it. */
export interface ThreadAnswer {
  readonly id: string;
  readonly asked: string;
  readonly answer: string;
  readonly answeredAt: string;
}

const SECRET_ANSWER = "A secret, which Octant did not keep";

/** One answer for each question of a set, so a set reads as the choices it made. */
function questionnaireAnswers(input: {
  readonly id: string;
  readonly questionnaire: Questionnaire;
  readonly answer: string;
  readonly answeredAt: string;
}): ReadonlyArray<ThreadAnswer> {
  const validated = validateQuestionnaireAnswer(input.questionnaire, input.answer);
  if (validated.status === "invalid") return [];
  return input.questionnaire.questions.map((question) => {
    const given = validated.response.answers.find((entry) => entry.questionId === question.id);
    const chosen =
      given?.customAnswer ??
      question.options
        .filter((option) => given?.selectedOptionIds.includes(option.id))
        .map((option) => option.label)
        .join(", ");
    return {
      id: `${input.id}:${question.id}`,
      asked: question.prompt,
      answer: chosen === "" ? "None selected" : chosen,
      answeredAt: input.answeredAt,
    };
  });
}

/**
 * The questions a native session's agents asked and the permissions the
 * person gave or refused. A call Octant Shield decided is not the person's
 * answer, and one that lapsed has none.
 */
export function sessionAnswers(view: NativeHarnessSessionView): ReadonlyArray<ThreadAnswer> {
  const questions = view.questions.flatMap((question): ReadonlyArray<ThreadAnswer> => {
    if (question.status !== "answered" || question.settledAt === undefined) return [];
    const id = String(question.id);
    const answeredAt = question.settledAt;
    if (question.answer === undefined)
      return [{ id, asked: question.prompt, answer: SECRET_ANSWER, answeredAt }];
    return question.questionnaire === undefined
      ? [{ id, asked: question.prompt, answer: question.answer, answeredAt }]
      : questionnaireAnswers({
          id,
          questionnaire: question.questionnaire,
          answer: question.answer,
          answeredAt,
        });
  });
  const approvals = (view.approvals ?? []).flatMap((approval): ReadonlyArray<ThreadAnswer> => {
    if (approval.settledAt === undefined) return [];
    if (approval.shield?.verdict === "allow" || approval.shield?.verdict === "deny") return [];
    if (approval.status !== "approved" && approval.status !== "denied") return [];
    return [
      {
        id: String(approval.id),
        asked: nativeHarnessApprovalLine(approval),
        answer:
          approval.status === "denied"
            ? "Denied"
            : approval.remembered === true
              ? "Allowed for this session"
              : "Allowed once",
        answeredAt: approval.settledAt,
      },
    ];
  });
  return newestFirst([...questions, ...approvals]);
}

/** The questions a text thread's replies asked while they were being written. */
export function folderlessThreadAnswers(view: FolderlessThreadView): ReadonlyArray<ThreadAnswer> {
  return newestFirst(
    view.turns
      .flatMap((turn) => turn.attempts)
      .flatMap((attempt) =>
        (attempt.answeredQuestions ?? []).flatMap((question): ReadonlyArray<ThreadAnswer> => {
          const id = question.requestId;
          const { answeredAt } = question;
          if (question.answer === undefined)
            return [{ id, asked: question.prompt, answer: SECRET_ANSWER, answeredAt }];
          return question.questionnaire === undefined
            ? [{ id, asked: question.prompt, answer: question.answer, answeredAt }]
            : questionnaireAnswers({
                id,
                questionnaire: question.questionnaire,
                answer: question.answer,
                answeredAt,
              });
        }),
      ),
  );
}

function newestFirst(answers: ReadonlyArray<ThreadAnswer>): ReadonlyArray<ThreadAnswer> {
  return answers.toSorted((a, b) => b.answeredAt.localeCompare(a.answeredAt));
}
