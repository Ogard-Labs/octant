import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasChoiceBlock, CanvasChoiceCandidate } from "@octant/contracts/canvas";
import { useState } from "react";
import { OctantButton } from "../../ui/base/OctantButton";

/** What became of keeping the look or template behind a chosen option. */
export type CanvasChoiceKeepResult =
  | { readonly status: "kept"; readonly message: string }
  | { readonly status: "refused"; readonly message: string };

/**
 * Keeps the look a Canvas wears, or the Canvas as a template, in the
 * person's library. It is their own act from their window: the host reads the
 * Canvas under that window's authority, and an agent never reaches it.
 */
export type CanvasChoiceKeep = (
  candidate: CanvasChoiceCandidate,
  label: string,
) => Promise<CanvasChoiceKeepResult>;

/**
 * Keeps through the person's own library: the host reads the named Canvas the
 * way the window may read it, so an agent never keeps one for them.
 */
export function canvasChoiceKeeper(
  change: NonNullable<CanvasClient["changeLibrary"]>,
): CanvasChoiceKeep {
  return async (candidate, label) => {
    const result = await change(
      candidate.keep === "look"
        ? { kind: "save-look", canvasId: candidate.canvasId }
        : { kind: "save-template", canvasId: candidate.canvasId },
    );
    if (result.kind === "canvas-library-refused") {
      return { status: "refused", message: result.message };
    }
    // Name what was kept by its own name, the newest in the library, so an
    // option that now stands for another Canvas never keeps under its label
    // unseen.
    const { looks, templates } = result.library;
    if (candidate.keep === "look") {
      const kept = newest(looks)?.designSystem.name ?? label;
      return { status: "kept", message: `${kept} is in your looks now.` };
    }
    const kept = newest(templates)?.title ?? label;
    const leftOut = (result.omitted ?? []).length;
    return {
      status: "kept",
      message:
        leftOut === 0
          ? `${kept} is in your templates now.`
          : `${kept} is in your templates now. ${leftOut === 1 ? "One picture, file, or source" : `${String(leftOut)} pictures, files, or sources`} stayed with its Canvas, each marked by a note.`,
    };
  };
}

function newest<T extends { readonly savedAt: string }>(kept: ReadonlyArray<T>): T | undefined {
  return kept.reduce<T | undefined>(
    (latest, entry) => (latest === undefined || entry.savedAt > latest.savedAt ? entry : latest),
    undefined,
  );
}

/** A chosen option that stands for a look or a template, with its label. */
export interface CanvasChoiceChosenCandidate {
  readonly candidate: CanvasChoiceCandidate;
  readonly label: string;
}

/**
 * The options the person chose that stand for a look or a template, in the
 * block's own order. An answer names options by id; a candidate whose
 * question or option is gone, or was not chosen, is not offered.
 */
export function canvasChoiceChosenCandidates(
  block: Pick<CanvasChoiceBlock, "questions" | "candidates">,
  answers: ReadonlyArray<{
    readonly questionId: string;
    readonly selectedOptionIds: ReadonlyArray<string>;
  }>,
): ReadonlyArray<CanvasChoiceChosenCandidate> {
  return (block.candidates ?? []).flatMap((candidate) => {
    const chosen = answers.some(
      (answer) =>
        answer.questionId === candidate.questionId &&
        answer.selectedOptionIds.includes(candidate.optionId),
    );
    if (!chosen) return [];
    const option = block.questions
      .find((question) => question.id === candidate.questionId)
      ?.options.find((candidateOption) => candidateOption.id === candidate.optionId);
    return option === undefined ? [] : [{ candidate, label: option.label }];
  });
}

/**
 * Under a choice whose options stand for looks or templates: once the person
 * chooses one, they can keep it from here. Nothing is kept until they press
 * Keep, and each is kept once per sitting.
 */
export function ChoiceKeepOffers(props: {
  readonly chosen: ReadonlyArray<CanvasChoiceChosenCandidate>;
  readonly keep: CanvasChoiceKeep;
}) {
  const [pending, setPending] = useState<string | undefined>(undefined);
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, CanvasChoiceKeepResult>>>({});
  if (props.chosen.length === 0) return null;

  async function keep(chosen: CanvasChoiceChosenCandidate, key: string): Promise<void> {
    setPending(key);
    let result: CanvasChoiceKeepResult;
    try {
      result = await props.keep(chosen.candidate, chosen.label);
    } catch {
      result = { status: "refused", message: `${chosen.label} could not be kept. Try again.` };
    }
    setOutcomes((current) => ({ ...current, [key]: result }));
    setPending(undefined);
  }

  return (
    <ul aria-label="Keep what you chose" className="canvas-choice__keep">
      {props.chosen.map((chosen) => {
        const { candidate, label } = chosen;
        const key = `${candidate.questionId}\u0000${candidate.optionId}\u0000${candidate.keep}`;
        const outcome = outcomes[key];
        return (
          <li className="canvas-choice__keep-row" key={key}>
            <span className="canvas-choice__keep-label">
              {candidate.keep === "look" ? `${label}: a look` : `${label}: a template`}
            </span>
            {outcome?.status === "kept" ? (
              <span className="canvas-choice__sent-note" role="status">
                {outcome.message}
              </span>
            ) : (
              <>
                <OctantButton
                  disabled={pending !== undefined}
                  onClick={() => void keep(chosen, key)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {candidate.keep === "look" ? "Keep this look" : "Keep as a template"}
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
