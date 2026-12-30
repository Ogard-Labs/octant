import type { Questionnaire } from "@octant/contracts";
import { redactDiagnosticText } from "./diagnosticsPolicy";
import { questionnaireAnswerValues, validateQuestionnaireAnswer } from "./questionnaire";

/**
 * The step a turn keeps once the person answered an agent's question. The card
 * goes when it is answered, so without it the thread showed neither what was
 * asked nor what the person chose. It reads as words ("Your answer") wherever
 * a tool's name is shown.
 */
export const ANSWERED_QUESTION_STEP = "your-answer";

/** Between a question and its answer; it reads as a space where a line is not split at it. */
export const ANSWER_SEPARATOR = "\t";

const MAX_QUESTION_CHARACTERS = 200;
const MAX_ANSWER_CHARACTERS = 300;

/** An id of the step's own, so it never folds into the call that asked. */
export function answeredQuestionStepId(requestId: string): string {
  return `${ANSWERED_QUESTION_STEP}:${requestId}`;
}

/**
 * One line for each question with the answer given: "Keep the old name? Yes".
 * Diagnostics' redaction runs over it, since the answer can be the person's own
 * words, and a host takes out the secret formats it knows as well. A question
 * that asks for a secret has no line at all; the caller leaves it out.
 */
export function answeredQuestionText(input: {
  readonly prompt: string;
  readonly questionnaire?: Questionnaire | undefined;
  readonly response: string;
}): string | undefined {
  const lines = answeredPairs(input).flatMap(({ question, answer }) => {
    const said = line(answer, MAX_ANSWER_CHARACTERS);
    const asked = line(question, MAX_QUESTION_CHARACTERS);
    if (said === "") return [];
    return [
      asked === ""
        ? said
        : `${asked}${/[?!.:]$/u.test(asked) ? "" : ":"}${ANSWER_SEPARATOR}${said}`,
    ];
  });
  return lines.length === 0 ? undefined : lines.join("\n");
}

function answeredPairs(input: {
  readonly prompt: string;
  readonly questionnaire?: Questionnaire | undefined;
  readonly response: string;
}): ReadonlyArray<{ readonly question: string; readonly answer: string }> {
  const { questionnaire } = input;
  if (questionnaire === undefined) return [{ question: input.prompt, answer: input.response }];
  const read = validateQuestionnaireAnswer(questionnaire, input.response);
  if (read.status === "invalid") return [];
  const values = questionnaireAnswerValues(questionnaire, read.response);
  return [
    ...questionnaire.questions.map((question, index) => ({
      question: question.prompt,
      answer: (values[index] ?? []).join(", "),
    })),
    ...(read.response.comment === undefined
      ? []
      : [{ question: "Comment", answer: read.response.comment }]),
  ];
}

function line(text: string, limit: number): string {
  const characters = Array.from(redactDiagnosticText(text).text.replace(/\s+/gu, " ").trim());
  return characters.length <= limit
    ? characters.join("")
    : `${characters
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`;
}
