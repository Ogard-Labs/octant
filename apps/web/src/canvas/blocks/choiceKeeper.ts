import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasChoiceAnswerChange, CanvasId } from "@octant/contracts";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import {
  canvasChoiceChoosesCandidate,
  canvasChoiceKeepOffers,
  type CanvasChoiceKeep,
} from "./ChoiceKeepOffers";

/**
 * Keeps through the person's own library. A keep names the saved answer and
 * its option, and the host keeps the Canvas, at the version, it pinned when it
 * admitted that answer, so an agent never keeps one for them and never
 * changes what they chose. Recording an answer sent whole saves it as the
 * person's answer first, which is when the host pins it.
 */
export function canvasChoiceKeeper(port: {
  readonly canvasId: CanvasId;
  readonly change: NonNullable<CanvasClient["changeLibrary"]>;
  readonly load?: CanvasClient["choiceAnswers"];
  readonly revise?: CanvasClient["reviseChoiceAnswers"];
}): CanvasChoiceKeep {
  const { canvasId, change, load, revise } = port;
  return {
    keep: async (offer) => {
      const result = await change({
        kind: "keep-chosen",
        canvasId,
        blockId: offer.blockId,
        questionId: offer.questionId,
        optionId: offer.optionId,
        keep: offer.keep,
      });
      if (result.kind === "canvas-library-refused") {
        return { status: "refused", message: result.message };
      }
      // Name what was kept by its own name, the newest in the library, so it
      // reads as what the host kept rather than as the option's label.
      const { looks, templates } = result.library;
      if (offer.keep === "look") {
        const kept = newest(looks)?.designSystem.name ?? offer.label;
        return { status: "kept", message: `${kept} is in your looks now.` };
      }
      const kept = newest(templates)?.title ?? offer.label;
      const leftOut = (result.omitted ?? []).length;
      return {
        status: "kept",
        message:
          leftOut === 0
            ? `${kept} is in your templates now.`
            : `${kept} is in your templates now. ${leftOut === 1 ? "One picture, file, or source" : `${String(leftOut)} pictures, files, or sources`} stayed with its artifact, each marked by a note.`,
      };
    },
    ...(load === undefined || revise === undefined
      ? {}
      : {
          record: async (block, response) => {
            if (!canvasChoiceChoosesCandidate(block, response)) return undefined;
            const changes = response.answers.flatMap((answer): CanvasChoiceAnswerChange[] => {
              const question = block.questions.find((entry) => entry.id === answer.questionId);
              const choosesCandidate = (block.candidates ?? []).some(
                (candidate) =>
                  candidate.questionId === answer.questionId &&
                  answer.selectedOptionIds.includes(candidate.optionId),
              );
              return question === undefined || !choosesCandidate
                ? []
                : [
                    {
                      kind: "set",
                      blockId: block.blockId,
                      questionId: question.id,
                      questionFingerprint: canvasChoiceQuestionFingerprint(question, block),
                      selectedOptionIds: answer.selectedOptionIds,
                    },
                  ];
            });
            // Another window may save an answer between the read and the
            // write; the host refuses that as stale, and this reads again once.
            // A question an agent changed since the person read it pins
            // nothing, and they are asked to choose again.
            for (let attempt = 0; attempt < 2; attempt += 1) {
              const before = await load(canvasId);
              if (before.kind !== "ready") return undefined;
              const result = await revise({
                kind: "canvas-choice-answers-revise",
                canvasId,
                expectedSequence: before.sequence,
                changes,
              });
              if (result.kind === "accepted") {
                const after = await load(canvasId);
                return {
                  status: "recorded",
                  offers:
                    after.kind === "ready" ? canvasChoiceKeepOffers(block, after.answers) : [],
                };
              }
              if (result.denialCode === "question-changed") return { status: "question-changed" };
              if (result.denialCode !== "stale-version") return undefined;
            }
            return undefined;
          },
        }),
  };
}

function newest<T extends { readonly savedAt: string }>(kept: ReadonlyArray<T>): T | undefined {
  return kept.reduce<T | undefined>(
    (latest, entry) => (latest === undefined || entry.savedAt > latest.savedAt ? entry : latest),
    undefined,
  );
}
