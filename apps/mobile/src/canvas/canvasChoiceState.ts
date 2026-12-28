import {
  CanvasActor,
  decodeUtcTimestamp,
  type CanvasChoiceAnswer,
  type CanvasChoiceAnswerChange,
  type CanvasChoiceBlock,
  type QuestionnaireResponse,
} from "@octant/contracts";
import { Schema } from "effect";

const FALLBACK_LOCAL_ACTOR = Schema.decodeUnknownSync(CanvasActor)({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000000",
});

export interface ChoiceAnswersSnapshot {
  readonly answers: ReadonlyArray<CanvasChoiceAnswer>;
  readonly sequence: number;
}

/**
 * Formats an inline choice block's response as the person's message to the
 * owning thread, matching `docs/design/canvas.md#choice-block` and the desktop
 * client's `canvasChoiceMessage`.
 */
export function formatMobileCanvasChoiceMessage(input: {
  readonly canvasTitle: string;
  readonly canvasId: string;
  readonly block: Pick<CanvasChoiceBlock, "blockId" | "prompt" | "questions">;
  readonly response: QuestionnaireResponse;
}): string {
  const lines = input.block.questions.map((question) => {
    const answer = input.response.answers.find((entry) => entry.questionId === question.id);
    if (answer?.customAnswer !== undefined) {
      return `- ${question.prompt}: written answer: ${answer.customAnswer}`;
    }
    const labels = question.options
      .filter((option) => answer?.selectedOptionIds.includes(option.id) === true)
      .map((option) => option.label);
    return `- ${question.prompt}: ${labels.length === 0 ? "nothing chosen" : labels.join(", ")}`;
  });
  return [
    `My answer to "${input.block.prompt}" in the artifact "${input.canvasTitle}" (canvasId ${input.canvasId}, choice block "${String(input.block.blockId)}"):`,
    ...lines,
  ].join("\n");
}

/**
 * Monotonically merges a newly loaded or saved choice-answers snapshot into
 * current state so a delayed older read or save callback can never regress
 * `sequence` or overwrite fresher answers.
 */
export function reconcileChoiceAnswersState(
  current: ChoiceAnswersSnapshot,
  incoming: {
    readonly answers?: ReadonlyArray<CanvasChoiceAnswer> | undefined;
    readonly sequence: number;
  },
): ChoiceAnswersSnapshot {
  if (incoming.sequence < current.sequence) return current;
  if (incoming.sequence === current.sequence && incoming.answers === undefined) return current;
  return {
    answers: incoming.answers ?? current.answers,
    sequence: incoming.sequence,
  };
}

/**
 * Applies host-accepted choice changes onto the locally held answers so a
 * subsequent edit still holds the updated answers and sequence even if the
 * follow-up `GET /api/canvas/choice-answers` read fails.
 */
export function applyAcceptedChoiceChanges(
  current: ReadonlyArray<CanvasChoiceAnswer>,
  block: Pick<CanvasChoiceBlock, "blockId" | "questions">,
  changes: ReadonlyArray<CanvasChoiceAnswerChange>,
  answeredAtIso: string,
): ReadonlyArray<CanvasChoiceAnswer> {
  let next = [...current];
  const answeredAt = decodeUtcTimestamp(answeredAtIso);
  for (const change of changes) {
    const matches = (entry: CanvasChoiceAnswer) =>
      String(entry.blockId) === String(change.blockId) && entry.questionId === change.questionId;
    const previous = next.find(matches);
    next = next.filter((entry) => !matches(entry));
    if (change.kind === "clear") continue;
    const question = block.questions.find((candidate) => candidate.id === change.questionId);
    const selectedLabels =
      question === undefined
        ? undefined
        : question.options
            .filter((option) => change.selectedOptionIds.includes(option.id))
            .map((option) => option.label);
    next.push({
      blockId: change.blockId,
      questionId: change.questionId,
      questionFingerprint: change.questionFingerprint,
      selectedOptionIds: [...change.selectedOptionIds],
      ...(selectedLabels !== undefined && selectedLabels.length > 0 ? { selectedLabels } : {}),
      ...(change.customAnswer === undefined ? {} : { customAnswer: change.customAnswer }),
      ...(change.note === undefined ? {} : { note: change.note }),
      ...(change.acceptedRecommendation === true ? { acceptedRecommendation: true } : {}),
      ...(change.reviewContext === undefined ? {} : { reviewContext: change.reviewContext }),
      author: previous?.author ?? FALLBACK_LOCAL_ACTOR,
      answeredAt,
    });
  }
  return next;
}
