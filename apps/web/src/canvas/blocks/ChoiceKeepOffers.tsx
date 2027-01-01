import type { CanvasBlockId, CanvasChoiceBlock } from "@octant/contracts/canvas";
import type { CanvasChoiceAnswer, QuestionnaireResponse } from "@octant/contracts";
import { canvasChoiceFormState } from "@octant/domain";
import { useState } from "react";
import { OctantButton } from "../../ui/base/OctantButton";

/** What became of keeping the look or template behind a chosen option. */
export type CanvasChoiceKeepResult =
  | { readonly status: "kept"; readonly message: string }
  | { readonly status: "refused"; readonly message: string };

/**
 * One chosen option of a saved answer that stands for a look or a template.
 * It names the answer, never a Canvas: the host keeps the Canvas, at the
 * version, it pinned when it admitted that answer.
 */
export interface CanvasChoiceKeepOffer {
  readonly blockId: CanvasBlockId;
  readonly questionId: string;
  readonly optionId: string;
  readonly keep: "look" | "template";
  /** The option's label as the person saw it when they answered. */
  readonly label: string;
}

/**
 * What recording an answer sent whole came to: what it offers to keep, or
 * that the question changed after the person read it, so nothing was pinned
 * and they choose again to keep anything.
 */
export type CanvasChoiceRecorded =
  | { readonly status: "recorded"; readonly offers: ReadonlyArray<CanvasChoiceKeepOffer> }
  | { readonly status: "question-changed" };

/**
 * Keeps what a chosen option stood for in the person's library. It is their
 * own act from their window: the host reads the answer and the Canvas under
 * that window's authority, and an agent never reaches it.
 */
export interface CanvasChoiceKeep {
  readonly keep: (offer: CanvasChoiceKeepOffer) => Promise<CanvasChoiceKeepResult>;
  /**
   * Records an answer sent whole as the person's saved answer, so the host
   * pins what its chosen options stand for as they send it, and resolves to
   * what the recorded answer offers to keep, or to nothing when nothing was
   * recorded. Absent where the window records no answers; a form that saves
   * as the person picks needs none.
   */
  readonly record?: (
    block: CanvasChoiceBlock,
    response: QuestionnaireResponse,
  ) => Promise<CanvasChoiceRecorded | undefined>;
}

/**
 * What this block's saved answers offer to keep, in the block's order: the
 * keeps the host pinned on each answer made against its question as it reads
 * now. An answer to a question an agent has since changed offers nothing, and
 * what the block's options name now never enters into it.
 */
export function canvasChoiceKeepOffers(
  block: Pick<CanvasChoiceBlock, "blockId" | "questions" | "candidates">,
  answers: ReadonlyArray<CanvasChoiceAnswer>,
): ReadonlyArray<CanvasChoiceKeepOffer> {
  return canvasChoiceFormState(block, answers).questions.flatMap(({ answer }) =>
    answer === undefined
      ? []
      : (answer.keeps ?? []).map((pinned) => ({
          blockId: answer.blockId,
          questionId: answer.questionId,
          optionId: pinned.optionId,
          keep: pinned.keep,
          label: pinned.label,
        })),
  );
}

/** Whether a response chooses an option the block says stands for a look or a template. */
export function canvasChoiceChoosesCandidate(
  block: Pick<CanvasChoiceBlock, "candidates">,
  response: Pick<QuestionnaireResponse, "answers">,
): boolean {
  return (block.candidates ?? []).some((candidate) =>
    response.answers.some(
      (answer) =>
        answer.questionId === candidate.questionId &&
        answer.selectedOptionIds.includes(candidate.optionId),
    ),
  );
}

/**
 * Under a choice whose options stand for looks or templates: once the person
 * has answered, they can keep what they chose from here. Nothing is kept
 * until they press Keep, and each is kept once per sitting.
 */
export function ChoiceKeepOffers(props: {
  readonly offers: ReadonlyArray<CanvasChoiceKeepOffer>;
  readonly keep: CanvasChoiceKeep;
}) {
  const [pending, setPending] = useState<string | undefined>(undefined);
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, CanvasChoiceKeepResult>>>({});
  if (props.offers.length === 0) return null;

  async function keep(offer: CanvasChoiceKeepOffer, key: string): Promise<void> {
    setPending(key);
    let result: CanvasChoiceKeepResult;
    try {
      result = await props.keep.keep(offer);
    } catch {
      result = { status: "refused", message: `${offer.label} could not be kept. Try again.` };
    }
    setOutcomes((current) => ({ ...current, [key]: result }));
    setPending(undefined);
  }

  return (
    <ul aria-label="Keep what you chose" className="canvas-choice__keep">
      {props.offers.map((offer) => {
        const { label } = offer;
        const key = [String(offer.blockId), offer.questionId, offer.optionId, offer.keep].join(
          "\u0000",
        );
        const outcome = outcomes[key];
        return (
          <li className="canvas-choice__keep-row" key={key}>
            <span className="canvas-choice__keep-label">
              {offer.keep === "look" ? `${label}: a look` : `${label}: a template`}
            </span>
            {outcome?.status === "kept" ? (
              <span className="canvas-choice__sent-note" role="status">
                {outcome.message}
              </span>
            ) : (
              <>
                <OctantButton
                  disabled={pending !== undefined}
                  onClick={() => void keep(offer, key)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {offer.keep === "look" ? "Keep this look" : "Keep as a template"}
                </OctantButton>
                {outcome === undefined ? null : (
                  <span className="canvas-choice__sent-note" role="status">
                    {outcome.message}
                  </span>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
