import type { QuestionnaireDraftIdentity } from "./questionnaireDrafts";
import type { Questionnaire } from "@octant/contracts";
import { QuestionnaireCard, type QuestionnaireCardProps } from "./QuestionnaireCard";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Eye, EyeOff } from "../ui/icons";
import {
  AskAnswer,
  AskCardError,
  AskCardHead,
  useAskPlace,
  type AskKind,
} from "../ui/base/OctantApprovalCard";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { chooseByNumber } from "../ui/base/radioGroupKeys";
import { OptionCheck, OptionMark } from "./OptionKey";

export interface ProviderQuestionCardProps {
  readonly draftIdentity?: QuestionnaireDraftIdentity | undefined;
  /** A disconnected child still shows the question and lets the person leave it. */
  readonly disabled?: boolean | undefined;
  readonly questionnaire?: Questionnaire | undefined;
  readonly prompt: string;
  readonly options: ReadonlyArray<{
    readonly label: string;
    readonly description?: string | undefined;
  }>;
  /** Where this question sits in a set the provider asked at once. */
  readonly questionIndex?: number | undefined;
  readonly questionCount?: number | undefined;
  readonly fileTarget?: QuestionnaireCardProps["fileTarget"];
  readonly onAnswer: QuestionnaireCardProps["onAnswer"];
  /** Ends the turn without answering; offered only when the host exposes one. */
  readonly onDismiss?: (() => void) | undefined;
  /** Who asks (a child's task, connection, model and folder), in the card's head. */
  readonly meta?: ReactNode;
  /** Extra class for the surface's own layout, e.g. a thread-column wrapper. */
  readonly className?: string | undefined;
  /**
   * The provider asks for a secret: the typed answer is masked until the
   * person reveals it, and the host passes it on without recording it.
   */
  readonly secret?: boolean | undefined;
  /** Underlying request identifier so `AskStack` can select and focus this exact card. */
  readonly requestId?: string | undefined;
  /** Optional canonical pending-request kind (e.g. `lead-question`, `child-question`). */
  readonly requestKind?: string | undefined;
  /** Optional child subagent run identifier for matching child-run questions. */
  readonly childRunId?: string | undefined;
}

const CUSTOM = "octant-question-custom";

/**
 * One question a running provider turn asked the person and is blocked on,
 * laid out so it can be answered without guessing: the question, each offered
 * answer with what it means, a text field for answers no option covers, and
 * the two ways out — dismiss the turn, or send this question's answer. When
 * the provider asked several questions at once the card names its place in
 * the set; each question is answered in order and the driver holds the set's
 * answers until the last one.
 */
export function ProviderQuestionCard(props: ProviderQuestionCardProps) {
  // A secret is only ever typed into the masked field, never kept as a draft.
  if (props.questionnaire !== undefined && props.secret !== true)
    return <QuestionnaireCard {...props} questionnaire={props.questionnaire} />;
  return <SingleQuestionCard {...props} />;
}

function SingleQuestionCard(props: ProviderQuestionCardProps) {
  const secret = props.secret === true;
  // A secret is typed, so its field is open from the start.
  const [selected, setSelected] = useState<string | undefined>(secret ? CUSTOM : undefined);
  const [customAnswer, setCustomAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = sending || props.disabled === true;
  const [error, setError] = useState<string | undefined>(undefined);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const customInputRef = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const place = useAskPlace(root);
  const questionId = useId();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const custom = selected === CUSTOM;
  useEffect(() => {
    if (custom && !secret) customInputRef.current?.focus();
  }, [custom, secret]);
  const count = props.questionCount ?? 1;
  const index = props.questionIndex ?? 1;
  // A secret goes to the agent exactly as typed: spaces at either end can be
  // part of a passphrase, so only a plain answer is trimmed. Either way a
  // blank answer cannot be sent.
  const answer = custom
    ? secret
      ? customAnswer
      : customAnswer.trim()
    : (props.options.find((o) => o.label === selected)?.label ?? "");
  const blank = custom ? customAnswer.trim().length === 0 : answer.length === 0;
  const last = index >= count;
  // A secret is a sign-in's own ask; a question with nothing to pick from asks
  // only for words; any other is a choice.
  const kind: AskKind = secret ? "sign-in" : props.options.length === 0 ? "input" : "question";
  const submit = async () => {
    if (busy || blank || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError(undefined);
    try {
      const result = await props.onAnswer(answer);
      if (!mounted.current) return;
      if (result === false) {
        setError("Could not send that answer. Try again.");
      } else if (secret) {
        setCustomAnswer("");
        setRevealed(false);
      }
    } catch {
      if (!mounted.current) return;
      setError("Could not send that answer. Try again.");
    } finally {
      inFlight.current = false;
      if (mounted.current) setSending(false);
    }
  };
  const submitOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };
  return (
    <section
      aria-label="Provider question"
      className={`ask-card${props.className === undefined ? "" : ` ${props.className}`}`}
      hidden={place?.hidden}
      data-ask-kind={kind}
      {...(props.requestId === undefined ? {} : { "data-ask-request-id": props.requestId })}
      {...(props.requestKind === undefined ? {} : { "data-ask-request-kind": props.requestKind })}
      {...(props.childRunId === undefined ? {} : { "data-ask-child-run-id": props.childRunId })}
      // Numbers pick from anywhere in the card, Submit included; arrows stay
      // on the choice group.
      onKeyDown={chooseByNumber}
      ref={root}
    >
      <AskCardHead
        kind={kind}
        meta={props.meta}
        place={place}
        question={props.prompt}
        questionId={questionId}
        {...(count > 1 ? { reason: `Question ${String(index)} of ${String(count)}` } : {})}
      />
      <div className="ask-card__body">
        <OctantRadioGroup
          aria-labelledby={questionId}
          className="questionnaire__choices"
          disabled={busy}
          onValueChange={setSelected}
          value={selected ?? ""}
        >
          {props.options.map((option, index) => (
            <OctantRadioGroupItem
              className="questionnaire__option"
              key={option.label}
              size={null}
              value={option.label}
              variant="bare"
            >
              <OptionMark index={index} />
              <span className="questionnaire__option-text">
                <span className="provider-question-card__option-label">{option.label}</span>
                {option.description === undefined ? null : (
                  <span className="questionnaire__option-description">{option.description}</span>
                )}
              </span>
              <OptionCheck />
            </OctantRadioGroupItem>
          ))}
          <OctantRadioGroupItem
            className="questionnaire__option"
            size={null}
            value={CUSTOM}
            variant="bare"
          >
            <OptionMark index={props.options.length} />
            <span className="questionnaire__option-text">Type your own answer</span>
            <OptionCheck />
          </OctantRadioGroupItem>
          {!custom ? null : (
            <div className="provider-question-card__written">
              {secret ? (
                <>
                  <OctantInput
                    aria-label="Your secret answer"
                    autoCapitalize="off"
                    autoComplete="off"
                    disabled={busy}
                    onChange={(event) => setCustomAnswer(event.target.value)}
                    onKeyDown={submitOnEnter}
                    placeholder="Type the secret…"
                    ref={customInputRef}
                    spellCheck={false}
                    type={revealed ? "text" : "password"}
                    value={customAnswer}
                  />
                  <OctantIconButton
                    aria-pressed={revealed}
                    disabled={busy || customAnswer.length === 0}
                    label={revealed ? "Hide answer" : "Show answer"}
                    onClick={() => setRevealed(!revealed)}
                    type="button"
                  >
                    {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
                  </OctantIconButton>
                </>
              ) : (
                <OctantInput
                  aria-label="Your answer"
                  disabled={busy}
                  onChange={(event) => setCustomAnswer(event.target.value)}
                  onKeyDown={submitOnEnter}
                  placeholder="Type your answer…"
                  ref={customInputRef}
                  value={customAnswer}
                />
              )}
            </div>
          )}
        </OctantRadioGroup>
      </div>
      <div className="ask-card__foot">
        {/* What becomes of a secret is context the ask itself carries, so it
            stands at the foot's start, beside the answers. */}
        {secret ? (
          <div className="ask-card__where">
            Sent only to the agent. Octant does not save it or add it to the thread.
          </div>
        ) : null}
        <div className="ask-card__answers">
          {props.onDismiss === undefined ? null : (
            <AskAnswer disabled={busy} onClick={props.onDismiss} tone="way-out">
              Dismiss
            </AskAnswer>
          )}
          <AskAnswer disabled={blank || busy} onClick={() => void submit()} tone="proceed">
            {sending ? "Sending…" : last ? "Submit" : "Next"}
          </AskAnswer>
        </div>
      </div>
      {error === undefined ? null : <AskCardError>{error}</AskCardError>}
    </section>
  );
}
