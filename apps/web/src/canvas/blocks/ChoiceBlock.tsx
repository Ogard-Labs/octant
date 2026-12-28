import type { CanvasChoiceBlock } from "@octant/contracts/canvas";
import type { CanvasChoiceAnswer, QuestionnaireResponse } from "@octant/contracts";
import { isCompactInlineChoice, validateCanvasChoiceAnswer } from "@octant/domain";
import { useState } from "react";
import { Check } from "../../ui/icons";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { QuestionnaireCard } from "../../transcript/QuestionnaireCard";
import { DecisionForm } from "./DecisionForm";
import {
  canvasChoiceChoosesCandidate,
  canvasChoiceKeepOffers,
  ChoiceKeepOffers,
  type CanvasChoiceKeep,
  type CanvasChoiceRecorded,
} from "./ChoiceKeepOffers";
import { useCanvasChoiceAnswers, type CanvasChoiceAnswersPort } from "./useCanvasChoiceAnswers";

export type { CanvasChoiceAnswersPort } from "./useCanvasChoiceAnswers";
export type {
  CanvasChoiceKeep,
  CanvasChoiceKeepOffer,
  CanvasChoiceKeepResult,
  CanvasChoiceRecorded,
} from "./ChoiceKeepOffers";

export type CanvasChoiceSendResult =
  | { readonly status: "sent" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Whether this surface can send a person's answer to the Canvas's own thread.
 * Sending is their ordinary message to that thread; the runtime grants
 * nothing, and the host admits or refuses the message like any other.
 */
export type CanvasChoiceRuntime =
  | {
      readonly kind: "can-send";
      /** Names where the answer goes, on the send button. */
      readonly threadLabel: string;
      readonly onSend: (
        block: CanvasChoiceBlock,
        response: QuestionnaireResponse,
      ) => Promise<CanvasChoiceSendResult>;
      /**
       * Where the person's answers are saved. A host that offers it draws the
       * choice as a decision form, which saves as the person answers and sends
       * the saved answers with `onSendForm`; without it the block keeps the
       * draft in this view and sends it whole.
       */
      readonly answers?: CanvasChoiceAnswersPort;
      readonly onSendForm?: (
        block: CanvasChoiceBlock,
        answers: ReadonlyArray<CanvasChoiceAnswer>,
      ) => Promise<CanvasChoiceSendResult>;
      /** Keeps the look or template behind a chosen option; absent where the window keeps none. */
      readonly keep?: CanvasChoiceKeep;
    }
  | {
      readonly kind: "read-only";
      readonly reason: string;
      /** Saved answers are still shown, read only, where the host serves them. */
      readonly answers?: CanvasChoiceAnswersPort;
      /** Keeping needs no send: the person's library is theirs whatever the thread can take. */
      readonly keep?: CanvasChoiceKeep;
    };

/**
 * What a surface without a runtime says: the thread, a preview card, and an
 * export draw a Canvas without knowing whether its thread can take a message.
 */
export const CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON =
  "Open this artifact beside its thread to answer.";

export function ChoiceBlock(props: {
  readonly block: CanvasChoiceBlock;
  readonly runtime?: CanvasChoiceRuntime;
  readonly placement?: "document" | "thread";
}) {
  const { block, runtime, placement = "document" } = props;
  if (runtime?.answers !== undefined) {
    return <SavedChoiceForm block={block} runtime={runtime} port={runtime.answers} />;
  }
  if (runtime?.kind !== "can-send") {
    return (
      <CanvasChoiceReadOnly
        block={block}
        reason={runtime?.reason ?? CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON}
      />
    );
  }
  // Long or sectioned decision forms save progress as the person goes in the sidebar;
  // if expanded in place inside a thread, keep them read-only rather than dropping saves.
  if (placement === "thread" && !isCompactInlineChoice(block)) {
    return <CanvasChoiceReadOnly block={block} reason={CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON} />;
  }
  const singleQuestion =
    placement === "thread" &&
    block.sections === undefined &&
    block.questions.length === 1 &&
    block.questions[0] !== undefined &&
    block.questions[0].options.every((option) => option.description === undefined)
      ? block.questions[0]
      : undefined;
  if (singleQuestion !== undefined) {
    return <InlineQuickReplyChoice block={block} question={singleQuestion} runtime={runtime} />;
  }
  return <SendableChoice block={block} runtime={runtime} />;
}

/**
 * Records a choice sent whole when it chooses an option that stands for a
 * look or a template, so the host pins what the option stood for as the
 * person sends it. A record that fails offers nothing to keep; it never stops
 * the answer reaching the thread.
 */
async function recordForKeeping(
  keep: CanvasChoiceKeep | undefined,
  block: CanvasChoiceBlock,
  response: QuestionnaireResponse,
): Promise<CanvasChoiceRecorded | undefined> {
  if (keep?.record === undefined || !canvasChoiceChoosesCandidate(block, response)) {
    return undefined;
  }
  try {
    return await keep.record(block, response);
  } catch {
    return undefined;
  }
}

/**
 * What a sent choice offers to keep. When the question changed before the
 * answer was recorded, nothing was pinned, and a short note says to choose
 * again rather than leaving the person to wonder why no Keep appears.
 */
function SentChoiceKeeps(props: {
  readonly recorded: CanvasChoiceRecorded | undefined;
  readonly keep: CanvasChoiceKeep | undefined;
}) {
  const { recorded, keep } = props;
  if (recorded === undefined || keep === undefined) return null;
  if (recorded.status === "question-changed") {
    return (
      <p
        className="canvas-choice__sent-note"
        role="status"
        data-testid="canvas-choice-choose-again"
      >
        The options changed before this was sent. Choose again to keep a look or template.
      </p>
    );
  }
  return <ChoiceKeepOffers offers={recorded.offers} keep={keep} />;
}

/** A choice sent whole, and once it is sent, the looks and templates it chose. */
function SendableChoice(props: {
  readonly block: CanvasChoiceBlock;
  readonly runtime: Extract<CanvasChoiceRuntime, { readonly kind: "can-send" }>;
}) {
  const { block, runtime } = props;
  // What the recorded answer offers to keep. The host pinned each option's
  // Canvas and version with the answer, so a later revision never changes it.
  const [recorded, setRecorded] = useState<CanvasChoiceRecorded | undefined>(undefined);
  const questionnaire = { allowComment: false, questions: block.questions };
  return (
    <div className="canvas-choice" data-state="can-send">
      <QuestionnaireCard
        page
        prompt={block.prompt}
        questionnaire={questionnaire}
        submitLabel={`Send to ${runtime.threadLabel}`}
        validateAnswer={validateCanvasChoiceAnswer}
        onAnswer={async (encoded) => {
          // The card only enables Send for an answer this same rule admits.
          const validated = validateCanvasChoiceAnswer(questionnaire, encoded);
          if (validated.status === "invalid") return { refused: validated.message };
          const outcome = await recordForKeeping(runtime.keep, block, validated.response);
          const result = await runtime.onSend(block, validated.response);
          if (result.status !== "sent") return { refused: result.message };
          setRecorded(outcome);
          return true;
        }}
      />
      <SentChoiceKeeps recorded={recorded} keep={runtime.keep} />
    </div>
  );
}

/**
 * Compact horizontal quick-reply bar for single-question choices rendered inline
 * inside a thread. Selecting options updates local draft state only; nothing
 * reaches the agent until the person explicitly presses Send.
 */
function InlineQuickReplyChoice(props: {
  readonly block: CanvasChoiceBlock;
  readonly question: CanvasChoiceBlock["questions"][number];
  readonly runtime: Extract<CanvasChoiceRuntime, { readonly kind: "can-send" }>;
}) {
  const { block, question, runtime } = props;
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentSummary, setSentSummary] = useState<string | undefined>(undefined);
  const [recorded, setRecorded] = useState<CanvasChoiceRecorded | undefined>(undefined);
  const [refusedMessage, setRefusedMessage] = useState<string | undefined>(undefined);

  const allowCustom = question.allowCustom !== false;
  const minSelections = question.minSelections ?? 1;
  const maxSelections =
    question.selection === "single" ? 1 : (question.maxSelections ?? question.options.length);

  const toggleOption = (optionId: string) => {
    if (busy || sentSummary !== undefined) return;
    setRefusedMessage(undefined);
    setCustomOpen(false);
    setCustomText("");
    setSelectedIds((current) => {
      const exists = current.includes(optionId);
      if (question.selection === "single") {
        if (exists) return minSelections === 0 ? [] : current;
        return [optionId];
      }
      if (exists) return current.filter((id) => id !== optionId);
      if (current.length >= maxSelections) return current;
      return [...current, optionId];
    });
  };

  const toggleCustom = () => {
    if (busy || sentSummary !== undefined) return;
    setRefusedMessage(undefined);
    setCustomOpen((open) => {
      const next = !open;
      if (next) setSelectedIds([]);
      else setCustomText("");
      return next;
    });
  };

  const trimmedCustom = customText.trim();
  const canSend =
    !busy &&
    sentSummary === undefined &&
    (customOpen
      ? trimmedCustom.length > 0
      : selectedIds.length >= minSelections && selectedIds.length <= maxSelections);

  const handleSend = async () => {
    if (!canSend) return;
    const questionnaire = { allowComment: false, questions: block.questions };
    const response: QuestionnaireResponse = {
      version: 1,
      answers: [
        customOpen
          ? { questionId: question.id, selectedOptionIds: [], customAnswer: trimmedCustom }
          : { questionId: question.id, selectedOptionIds: [...selectedIds] },
      ],
    };
    const validated = validateCanvasChoiceAnswer(questionnaire, JSON.stringify(response));
    if (validated.status === "invalid") {
      setRefusedMessage(validated.message);
      return;
    }
    setBusy(true);
    setRefusedMessage(undefined);
    try {
      const outcome = await recordForKeeping(runtime.keep, block, validated.response);
      const result = await runtime.onSend(block, validated.response);
      if (result.status === "sent") {
        const chosenLabels = customOpen
          ? trimmedCustom
          : question.options
              .filter((option) => selectedIds.includes(option.id))
              .map((option) => option.label)
              .join(", ");
        setSentSummary(chosenLabels || "Sent");
        setRecorded(outcome);
      } else {
        setRefusedMessage(result.message);
      }
    } catch {
      setRefusedMessage("Could not send your answer. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const showQuestionPrompt =
    question.prompt.trim().toLowerCase() !== block.prompt.trim().toLowerCase();

  return (
    <div
      className="canvas-choice canvas-choice--quick-reply"
      data-layout="quick-reply"
      data-state={sentSummary !== undefined ? "sent" : "can-send"}
      data-testid="canvas-choice-quick-reply"
    >
      <div className="canvas-choice__quick-header">
        <p className="canvas-choice__quick-prompt">{block.prompt}</p>
        {showQuestionPrompt ? (
          <p className="canvas-choice__quick-subprompt">{question.prompt}</p>
        ) : null}
      </div>
      <div className="canvas-choice__quick-row" role="group" aria-label={question.prompt}>
        {question.options.map((option) => {
          const selected = !customOpen && selectedIds.includes(option.id);
          return (
            <OctantButton
              key={option.id}
              type="button"
              size="sm"
              variant={selected ? "secondary" : "ghost"}
              aria-pressed={selected}
              disabled={busy || sentSummary !== undefined}
              data-recommended={option.recommended === true ? "true" : undefined}
              data-testid={`canvas-choice-option-${option.id}`}
              className="canvas-choice__pill"
              onClick={() => toggleOption(option.id)}
            >
              {selected ? <Check aria-hidden="true" size={16} /> : null}
              <span>{option.label}</span>
            </OctantButton>
          );
        })}
        {allowCustom ? (
          <OctantButton
            type="button"
            size="sm"
            variant={customOpen ? "secondary" : "ghost"}
            aria-pressed={customOpen}
            disabled={busy || sentSummary !== undefined}
            data-testid="canvas-choice-other"
            className="canvas-choice__pill"
            onClick={toggleCustom}
          >
            Other…
          </OctantButton>
        ) : null}
        <OctantButton
          type="button"
          size="sm"
          variant="solid"
          disabled={!canSend}
          aria-label={`Send to ${runtime.threadLabel}`}
          data-testid="canvas-choice-send"
          className="canvas-choice__send"
          onClick={() => void handleSend()}
        >
          {busy ? "Sending…" : sentSummary !== undefined ? "Sent" : "Send"}
        </OctantButton>
      </div>
      {customOpen && sentSummary === undefined ? (
        <div className="canvas-choice__custom-row">
          <OctantInput
            aria-label={`Written answer for ${question.prompt}`}
            data-testid="canvas-choice-custom-input"
            disabled={busy}
            placeholder="Write another option…"
            value={customText}
            onChange={(event) => {
              setRefusedMessage(undefined);
              setCustomText(event.target.value);
            }}
          />
        </div>
      ) : null}
      {sentSummary === undefined ? null : (
        <p className="canvas-choice__sent-note" role="status" data-testid="canvas-choice-sent">
          Sent to {runtime.threadLabel}: {sentSummary}
        </p>
      )}
      <SentChoiceKeeps recorded={recorded} keep={runtime.keep} />
      {refusedMessage === undefined ? null : (
        <OctantAlert tone="warning">{refusedMessage}</OctantAlert>
      )}
    </div>
  );
}

function SavedChoiceForm(props: {
  readonly block: CanvasChoiceBlock;
  readonly runtime: CanvasChoiceRuntime;
  readonly port: CanvasChoiceAnswersPort;
}) {
  const { block, runtime } = props;
  const { state, save } = useCanvasChoiceAnswers(props.port);
  if (state.status === "unavailable") {
    return <CanvasChoiceReadOnly block={block} reason={state.reason} />;
  }
  const sender =
    runtime.kind === "can-send" && runtime.onSendForm !== undefined ? runtime : undefined;
  const onSendForm = sender?.onSendForm;
  // What the saved answers pinned, to questions as they read now: what the
  // block's options name now never changes what an answer keeps.
  const offers =
    runtime.keep === undefined || state.status !== "ready"
      ? []
      : canvasChoiceKeepOffers(block, state.answers);
  const form = (
    <DecisionForm
      block={block}
      answers={state.status === "ready" ? state.answers : []}
      save={save}
      editable={sender !== undefined && state.status === "ready"}
      note={runtime.kind === "read-only" ? runtime.reason : undefined}
      send={
        sender === undefined || onSendForm === undefined
          ? undefined
          : {
              label: `Send to ${sender.threadLabel}`,
              onSend: (answers) =>
                sender.onSendForm?.(block, answers) ??
                Promise.resolve({
                  status: "refused" as const,
                  message: "This window cannot send.",
                }),
            }
      }
    />
  );
  if (offers.length === 0 || runtime.keep === undefined) return form;
  // The saved answers say what was chosen, so the offer stands as they change.
  return (
    <>
      {form}
      <ChoiceKeepOffers offers={offers} keep={runtime.keep} />
    </>
  );
}

/** The questions and their options as text, with why nothing can be sent here. */
export function CanvasChoiceReadOnly(props: {
  readonly block: Pick<CanvasChoiceBlock, "prompt" | "questions" | "sections">;
  readonly reason: string;
}) {
  const groups = props.block.sections ?? [
    {
      id: "all",
      title: undefined,
      intro: undefined,
      questionIds: props.block.questions.map((q) => q.id),
    },
  ];
  return (
    <section className="canvas-choice provider-question-card" data-state="read-only">
      <p className="provider-question-card__prompt">{props.block.prompt}</p>
      {groups.map((group) => (
        <div className="decision-form__section" key={group.id}>
          {group.title === undefined ? null : (
            <h3 className="decision-form__section-title">{group.title}</h3>
          )}
          {group.intro === undefined ? null : (
            <p className="decision-form__section-intro">{group.intro}</p>
          )}
          {group.questionIds.flatMap((questionId) => {
            const question = props.block.questions.find((candidate) => candidate.id === questionId);
            return question === undefined
              ? []
              : [
                  <div className="canvas-choice__question" key={question.id}>
                    <p className="canvas-choice__question-prompt">{question.prompt}</p>
                    <ul className="canvas-choice__options">
                      {question.options.map((option) => (
                        <li key={option.id}>
                          <span className="provider-question-card__option-label">
                            {option.label}
                          </span>
                          {option.description === undefined ? null : (
                            <span className="provider-question-card__option-description">
                              {" "}
                              {option.description}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>,
                ];
          })}
        </div>
      ))}
      <p className="canvas-choice__note" role="note">
        {props.reason}
      </p>
    </section>
  );
}
