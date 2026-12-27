import {
  CanvasChoiceAnswersReviseCommand,
  type CanvasChoiceAnswer,
  type CanvasChoiceAnswerDenialCode,
  type CanvasChoiceAnswerEvent,
  type CanvasChoiceAnswerKeep,
} from "@octant/contracts/canvas-choice-answer";
import type { CanvasBlock, CanvasChoiceBlock } from "@octant/contracts/canvas";
import type { CanvasActor, CanvasId, CanvasVersionId } from "@octant/contracts";
import { Schema } from "effect";
import { questionAnswerIsAllowed } from "./questionnaire";

type ChoiceQuestion = CanvasChoiceBlock["questions"][number];
type Timestamp = CanvasChoiceAnswer["answeredAt"];

/**
 * A short digest of what a question asks and offers: its id, prompt, kind of
 * selection, option ids and labels, selection limits, and whether it takes a
 * written answer or a note. When its block names candidates for the question,
 * it also covers each one's option, Canvas, and kind of keep, in a fixed
 * order, so an option pointed at another Canvas is asked again rather than
 * pinning a Canvas the person never saw, while candidates only listed in
 * another order change nothing. A question no candidate names reads as it
 * always has. The block is required so that no caller reads a question with
 * candidates without them. An answer is kept only while the question it was
 * made against reads the same, so an agent's reworded or re-optioned question
 * is asked again rather than inheriting an answer to a different one. (A
 * 53-bit string hash: it detects a change, it does not defend against one.)
 */
export function canvasChoiceQuestionFingerprint(
  question: ChoiceQuestion,
  block: Pick<CanvasChoiceBlock, "candidates">,
): string {
  const candidates = (block.candidates ?? [])
    .filter((candidate) => candidate.questionId === question.id)
    .map((candidate) => [candidate.optionId, String(candidate.canvasId), candidate.keep])
    .sort((left, right) => compareText(left.join("\u0000"), right.join("\u0000")));
  const text = JSON.stringify([
    question.id,
    question.prompt,
    question.selection,
    question.options.map((option) => [option.id, option.label]),
    question.minSelections ?? null,
    question.maxSelections ?? null,
    question.allowCustom ?? null,
    question.allowNote ?? null,
    ...(candidates.length === 0 ? [] : [candidates]),
  ]);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export interface CanvasChoiceAnswerState {
  readonly sequence: number;
  readonly answers: ReadonlyArray<CanvasChoiceAnswer>;
}

export const EMPTY_CANVAS_CHOICE_ANSWER_STATE: CanvasChoiceAnswerState = {
  sequence: 0,
  answers: [],
};

const sameQuestion = (
  entry: { readonly blockId: string; readonly questionId: string },
  blockId: string,
  questionId: string,
) => String(entry.blockId) === blockId && entry.questionId === questionId;

/** Fold one journaled event into the answers; replay and a live write use this one rule. */
export function applyCanvasChoiceAnswerEvent(
  state: CanvasChoiceAnswerState,
  event: CanvasChoiceAnswerEvent,
): CanvasChoiceAnswerState {
  if (event.kind === "set") {
    const { answer } = event.event;
    return {
      sequence: event.event.sequence,
      answers: [
        ...state.answers.filter(
          (entry) => !sameQuestion(entry, String(answer.blockId), answer.questionId),
        ),
        answer,
      ],
    };
  }
  const { blockId, questionId } = event.event;
  return {
    sequence: event.event.sequence,
    answers: state.answers.filter((entry) => !sameQuestion(entry, String(blockId), questionId)),
  };
}

export type CanvasChoiceAnswerAdmission =
  | { readonly kind: "accepted"; readonly events: ReadonlyArray<CanvasChoiceAnswerEvent> }
  | {
      readonly kind: "rejected";
      readonly code: CanvasChoiceAnswerDenialCode;
      readonly message: string;
    };

const reject = (code: CanvasChoiceAnswerDenialCode, message: string) =>
  ({ kind: "rejected", code, message }) as const;

/**
 * Decide a person's changes to a decision form's answers against the Canvas's
 * head version. Nothing is admitted unless every change is: the changes name a
 * choice block and question that exist there, each question once, carry the
 * fingerprint the window drew, obey the question's own rule, and arrive
 * against the sequence the window saw. The author and time are the host's,
 * never the request's, and so are the keeps: for each chosen option a
 * candidate stands for, the Canvas it names at the version `pinnedVersion`
 * reads for it now. An option the saved answer to the same reading of the
 * question already chose keeps the pin it has, so a retried send or a second
 * save of the same choice never moves what keeping it keeps. A candidate
 * whose Canvas has no version to pin is left out, and keeping it is refused.
 */
export function admitCanvasChoiceAnswersRevision(
  input: unknown,
  head: { readonly blocks: ReadonlyArray<CanvasBlock> },
  state: CanvasChoiceAnswerState,
  person: CanvasActor,
  at: Timestamp,
  pinnedVersion: (canvasId: CanvasId) => CanvasVersionId | undefined = () => undefined,
): CanvasChoiceAnswerAdmission {
  let command: CanvasChoiceAnswersReviseCommand;
  try {
    command = Schema.decodeUnknownSync(CanvasChoiceAnswersReviseCommand, {
      onExcessProperty: "error",
    })(input);
  } catch {
    return reject("malformed-request", "Artifact answers change is malformed.");
  }
  if (command.expectedSequence !== state.sequence) {
    return reject("stale-version", "The answers changed on the host; reload and try again.");
  }
  // Each change is decided against the answers as they stood before the
  // command, so one command answers each question at most once.
  const named = command.changes.map(
    (change) => `${String(change.blockId)}\u0000${change.questionId}`,
  );
  if (new Set(named).size !== named.length) {
    return reject("malformed-request", "Artifact answers change names a question more than once.");
  }
  const events: CanvasChoiceAnswerEvent[] = [];
  for (const [index, change] of command.changes.entries()) {
    const block = head.blocks.find(
      (candidate): candidate is CanvasChoiceBlock =>
        candidate.kind === "choice" && String(candidate.blockId) === String(change.blockId),
    );
    const question = block?.questions.find((candidate) => candidate.id === change.questionId);
    if (block === undefined || question === undefined) {
      return reject("unknown-question", "That question is no longer in the artifact.");
    }
    const sequence = state.sequence + index + 1;
    if (change.questionFingerprint !== canvasChoiceQuestionFingerprint(question, block)) {
      return reject("question-changed", "This question changed; reload to answer it again.");
    }
    if (change.kind === "clear") {
      events.push({
        kind: "cleared",
        event: {
          canvasId: command.canvasId,
          blockId: change.blockId,
          questionId: change.questionId,
          clearedBy: person,
          clearedAt: at,
          sequence,
        },
      });
      continue;
    }
    if (!questionAnswerIsAllowed(question, change)) {
      return reject("invalid-answer", "That answer does not fit the question's choices.");
    }
    if (change.note !== undefined && question.allowNote === false) {
      return reject("invalid-answer", "This question takes no note.");
    }
    if (change.acceptedRecommendation === true && change.customAnswer !== undefined) {
      return reject("invalid-answer", "A written answer is not an accepted recommendation.");
    }
    const carried = canvasChoiceKeepsCarriedOver(
      state.answers.find((entry) => sameQuestion(entry, String(change.blockId), change.questionId)),
      change,
    );
    const keeps = (block.candidates ?? []).flatMap((candidate) => {
      if (
        candidate.questionId !== question.id ||
        !change.selectedOptionIds.includes(candidate.optionId)
      ) {
        return [];
      }
      const option = question.options.find((entry) => entry.id === candidate.optionId);
      if (option === undefined) return [];
      const pinned = carried.find(
        (entry) =>
          entry.optionId === option.id &&
          entry.keep === candidate.keep &&
          String(entry.canvasId) === String(candidate.canvasId),
      );
      if (pinned !== undefined) return [pinned];
      const versionId = pinnedVersion(candidate.canvasId);
      return versionId === undefined
        ? []
        : [
            {
              optionId: option.id,
              label: option.label,
              canvasId: candidate.canvasId,
              versionId,
              keep: candidate.keep,
            },
          ];
    });
    events.push({
      kind: "set",
      event: {
        canvasId: command.canvasId,
        answer: {
          blockId: change.blockId,
          questionId: change.questionId,
          questionFingerprint: change.questionFingerprint,
          selectedOptionIds: change.selectedOptionIds,
          selectedLabels: question.options
            .filter((option) => change.selectedOptionIds.includes(option.id))
            .map((option) => option.label),
          ...(keeps.length === 0 ? {} : { keeps }),
          ...(change.customAnswer === undefined ? {} : { customAnswer: change.customAnswer }),
          ...(change.note === undefined ? {} : { note: change.note }),
          ...(change.acceptedRecommendation === true ? { acceptedRecommendation: true } : {}),
          ...(change.reviewContext === undefined ? {} : { reviewContext: change.reviewContext }),
          author: person,
          answeredAt: at,
        },
        sequence,
      },
    });
  }
  return { kind: "accepted", events };
}

/**
 * The pins an answer keeps from the answer it replaces: for each option the
 * held answer to the same reading of the question chose, and the new answer
 * still chooses, the pin the held answer has. A pin is only ever made for a
 * chosen option, so this is what the person chose before. A local write and
 * an answer taken in from another computer both keep these, so choosing the
 * same option again, or changing only a note, never moves what keeping it
 * keeps.
 */
export function canvasChoiceKeepsCarriedOver(
  held: CanvasChoiceAnswer | undefined,
  next: Pick<CanvasChoiceAnswer, "questionFingerprint" | "selectedOptionIds">,
): ReadonlyArray<CanvasChoiceAnswerKeep> {
  if (held === undefined || held.questionFingerprint !== next.questionFingerprint) return [];
  return (held.keeps ?? []).filter((entry) => next.selectedOptionIds.includes(entry.optionId));
}

/**
 * A saved answer as it travels to the person's other computers: without the
 * keeps this host pinned, which name versions on this computer. An answer
 * taken in from another computer offers nothing to keep until it is chosen
 * again here.
 */
export function canvasChoiceAnswerWithoutKeeps(answer: CanvasChoiceAnswer): CanvasChoiceAnswer {
  if (answer.keeps === undefined) return answer;
  const { keeps: _pinnedHere, ...rest } = answer;
  return rest;
}

/**
 * The option ids that accepting the agent's recommendation would select, or
 * nothing when the question has no unambiguous one: a single-choice question
 * needs exactly one recommended option, and a multiple-choice question needs
 * recommended options that satisfy its own selection limits.
 */
export function canvasChoiceRecommendedSelection(
  question: ChoiceQuestion,
): ReadonlyArray<string> | undefined {
  const recommended = question.options
    .filter((option) => option.recommended === true)
    .map((option) => option.id);
  if (recommended.length === 0) return undefined;
  if (question.selection === "single" && recommended.length !== 1) return undefined;
  return questionAnswerIsAllowed(question, { selectedOptionIds: recommended })
    ? recommended
    : undefined;
}

export interface CanvasChoiceQuestionState {
  readonly question: ChoiceQuestion;
  /** The saved answer, when it was made against the question as it reads now. */
  readonly answer: CanvasChoiceAnswer | undefined;
  /** An answer made against an earlier reading of the question. */
  readonly stale: CanvasChoiceAnswer | undefined;
  /** Optional (`minSelections` 0) and unanswered. */
  readonly skipped: boolean;
}

export interface CanvasChoiceFormState {
  readonly questions: ReadonlyArray<CanvasChoiceQuestionState>;
  readonly answered: number;
  readonly total: number;
  /** Every question is answered or optional. */
  readonly canSend: boolean;
}

/** Read a form's saved answers against its questions as they now read. */
export function canvasChoiceFormState(
  block: Pick<CanvasChoiceBlock, "blockId" | "questions" | "candidates">,
  answers: ReadonlyArray<CanvasChoiceAnswer>,
): CanvasChoiceFormState {
  const questions = block.questions.map((question): CanvasChoiceQuestionState => {
    const saved = answers.find((entry) => sameQuestion(entry, String(block.blockId), question.id));
    const current = saved?.questionFingerprint === canvasChoiceQuestionFingerprint(question, block);
    const answer = current ? saved : undefined;
    return {
      question,
      answer,
      stale: current ? undefined : saved,
      skipped: answer === undefined && question.minSelections === 0,
    };
  });
  return {
    questions,
    answered: questions.filter((entry) => entry.answer !== undefined).length,
    total: questions.length,
    canSend: questions.every((entry) => entry.answer !== undefined || entry.skipped),
  };
}
