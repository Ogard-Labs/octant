import { useQuestionnaireDraft, type QuestionnaireDraftIdentity } from "./questionnaireDrafts";
import {
  createRef,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  MAX_HARNESS_QUESTION_IMAGE_BYTES,
  type HarnessQuestionFile,
  type Questionnaire,
  type QuestionnaireResponse,
} from "@octant/contracts";
import { collectPastedImages } from "../folderless/composerImagePaste";
import {
  fileRefusal,
  prepareQuestionFiles,
  QUESTION_IMAGES,
  QuestionFiles,
  stageQuestionFiles,
  type QuestionFileTarget,
} from "./QuestionFiles";
import { validateQuestionnaireAnswer } from "@octant/domain";
import { OctantBadge } from "../ui/base/OctantBadge";
import { AskAnswer, AskCardError, AskCardHead, useAskPlace } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { Pencil, Rows2, Square } from "../ui/icons";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { chooseByNumber, chooseByNumberWithin } from "../ui/base/radioGroupKeys";
import { OptionCheck, OptionKey, OptionMark } from "./OptionKey";
import { QuestionnaireSummary, type QuestionnaireAnswerRule } from "./QuestionnaireSummary";

export { QuestionnaireSummary, type QuestionnaireAnswerRule };

export interface QuestionnaireCardProps {
  /** Who asks (a child's task, connection, model and folder), in the card's head. */
  readonly meta?: ReactNode | undefined;
  readonly draftIdentity?: QuestionnaireDraftIdentity | undefined;
  readonly fileTarget?: QuestionFileTarget | undefined;
  /** A disconnected child still shows the question and lets the person leave it. */
  readonly disabled?: boolean | undefined;
  readonly prompt: string;
  readonly questionnaire: Questionnaire;
  /**
   * `false` keeps the draft with a generic notice; `{ refused }` keeps it with
   * the host's own reason, so a person reads why their answer did not go.
   */
  readonly onAnswer: (
    answer: string,
    attachments?: ReadonlyArray<HarnessQuestionFile>,
  ) => QuestionnaireResult | Promise<QuestionnaireResult>;
  readonly onDismiss?: (() => void) | undefined;
  /** The send button's words; a Canvas names the thread the answer goes to. */
  readonly submitLabel?: string | undefined;
  readonly className?: string | undefined;
  /** The rule an answer is checked against; a Canvas form passes its own, without the inline ask's ceilings. */
  readonly validateAnswer?: QuestionnaireAnswerRule | undefined;
  /**
   * A Canvas form is a page: every question shows at once and the form grows,
   * so it offers no way to step through them.
   */
  readonly page?: boolean | undefined;
  /** Underlying request identifier so `AskStack` can select and focus this exact card. */
  readonly requestId?: string | undefined;
  /** Optional canonical pending-request kind (e.g. `lead-question`, `child-question`). */
  readonly requestKind?: string | undefined;
  /** Optional child subagent run identifier for matching child-run questions. */
  readonly childRunId?: string | undefined;
}

type QuestionnaireResult =
  | void
  | boolean
  | QuestionnaireRefusal
  | {
      readonly acceptedFiles: ReadonlyArray<
        Pick<HarnessQuestionFile, "questionId" | "displayName">
      >;
    };

export interface QuestionnaireRefusal {
  readonly refused: string;
}

type DraftAnswer = QuestionnaireResponse["answers"][number];
type Question = Questionnaire["questions"][number];

/** One question at a time with Back and Next, or every question stacked. */
type QuestionnaireLayout = "paged" | "all";

const LAYOUT_STORAGE_KEY = "octant.questionnaire.layout.v1";
/** The root of a card whose answers are sent: none, so it stands in no stack. */
const ANSWERED = createRef<HTMLElement>();
/** Where the sidebar becomes a drawer: a phone-width window. */
const PHONE_WIDTH = "(max-width: 680px)";
/** A stacked card taller than this share of the window steps instead. */
const STACKED_SHARE = 0.45;

/**
 * The person's own choice on this device. Reading the property can itself
 * throw where site data is blocked, so both directions are guarded and a
 * refusal only means the choice is not remembered.
 */
function storedLayout(): QuestionnaireLayout | undefined {
  try {
    const value = globalThis.localStorage?.getItem(LAYOUT_STORAGE_KEY);
    return value === "paged" || value === "all" ? value : undefined;
  } catch {
    return undefined;
  }
}

function rememberLayout(layout: QuestionnaireLayout): void {
  try {
    globalThis.localStorage?.setItem(LAYOUT_STORAGE_KEY, layout);
  } catch {
    // Not remembered: the next card measures again.
  }
}

function phoneWidth(): boolean {
  return typeof globalThis.matchMedia === "function" && globalThis.matchMedia(PHONE_WIDTH).matches;
}

/**
 * Where a card starts before it is measured: the person's choice, else one at
 * a time for more than two questions or a phone-width window, else all at once.
 */
function initialLayout(count: number): QuestionnaireLayout {
  const stored = storedLayout();
  if (stored !== undefined) return stored;
  return count > 2 || phoneWidth() ? "paged" : "all";
}

function isAnswered(answer: DraftAnswer | undefined): boolean {
  if (answer === undefined) return false;
  return (answer.customAnswer ?? "").trim() !== "" || answer.selectedOptionIds.length > 0;
}

/** The same words the phone uses for a question's limits. */
function selectionHint(question: Question): string {
  if (question.selection === "single") return "Choose one";
  const min = question.minSelections ?? 1;
  const max = question.maxSelections ?? question.options.length;
  if (min === max) return `Choose ${max}`;
  if (min === 0) return `Choose up to ${max}`;
  return `Choose ${min}–${max}`;
}

export function QuestionnaireCard(props: QuestionnaireCardProps) {
  return (
    <QuestionnaireEditor
      key={JSON.stringify([props.draftIdentity, props.prompt, props.questionnaire])}
      {...props}
    />
  );
}

function QuestionnaireEditor(props: QuestionnaireCardProps) {
  const id = useId();
  const draft = useQuestionnaireDraft(props.draftIdentity, props.prompt, props.questionnaire);
  const { answers, comment, files } = draft;
  const target =
    props.page === true || props.draftIdentity === undefined ? undefined : props.fileTarget;
  const setAnswers = (
    update: (current: ReadonlyArray<DraftAnswer>) => ReadonlyArray<DraftAnswer>,
  ) => draft.setDraft((current) => ({ ...current, answers: update(current.answers) }));
  const setComment = (comment: string) => draft.setDraft((current) => ({ ...current, comment }));
  const [notice, setNotice] = useState<string>();
  const [sending, setSending] = useState(false);
  const busy = sending || props.disabled === true;
  const [sent, setSent] = useState<{
    answer: string;
    files: ReadonlyArray<Pick<HarnessQuestionFile, "questionId" | "displayName">>;
  }>();
  const submitting = useRef(false);
  const questions = props.questionnaire.questions;
  const switchable = props.page !== true && questions.length > 1;
  const [layout, setLayout] = useState<QuestionnaireLayout>(() =>
    switchable ? initialLayout(questions.length) : "all",
  );
  const paged = switchable && layout === "paged";
  // A draft brought back opens on the first question still unanswered.
  const [step, setStep] = useState(() =>
    Math.max(
      0,
      questions.findIndex(
        (question) => !isAnswered(answers.find((entry) => entry.questionId === question.id)),
      ),
    ),
  );
  const [announcement, setAnnouncement] = useState("");
  // Fields the person opened; a field with words in it stays open by itself.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const form = useRef<HTMLFormElement>(null);
  // Once its answers are sent the card is their summary and no longer waits,
  // so it leaves the stack's count rather than being counted while gone.
  const place = useAskPlace(sent === undefined ? form : ANSWERED);
  const body = useRef<HTMLDivElement>(null);
  const focusAfterStep = useRef<number | undefined>(undefined);
  const [more, setMore] = useState<"above" | "below" | "both" | undefined>();

  const response = {
    version: 1 as const,
    answers: answers.map(({ customAnswer, ...answer }) => ({
      ...answer,
      ...(customAnswer === undefined || customAnswer.trim() === ""
        ? {}
        : { customAnswer: customAnswer.trim() }),
    })),
    ...(props.questionnaire.allowComment === false || comment.trim() === ""
      ? {}
      : { comment: comment.trim() }),
  };
  const encoded = JSON.stringify(response);
  const valid =
    (props.validateAnswer ?? validateQuestionnaireAnswer)(props.questionnaire, encoded).status ===
    "valid";
  const update = (answer: DraftAnswer) =>
    setAnswers((current) =>
      current.map((entry) => (entry.questionId === answer.questionId ? answer : entry)),
    );
  const answerOf = (question: Question) =>
    answers.find((entry) => entry.questionId === question.id);
  const answeredCount = questions.filter((question) => isAnswered(answerOf(question))).length;

  // Measured once, before the first paint, and only while the person has not
  // chosen: two questions with long options can still outgrow a short window.
  useLayoutEffect(() => {
    if (!switchable || layout !== "all" || storedLayout() !== undefined) return;
    const card = form.current;
    const scroller = body.current;
    if (card === null || scroller === null) return;
    const stacked = card.offsetHeight - scroller.clientHeight + scroller.scrollHeight;
    if (stacked > globalThis.innerHeight * STACKED_SHARE) setLayout("paged");
    // Only the first layout is measured; a later choice is the person's.
  }, []);

  // A list taller than the card fades at the edge it continues past instead
  // of being cut off there.
  useLayoutEffect(() => {
    const scroller = body.current;
    if (scroller === null) return;
    const measure = () => {
      const above = scroller.scrollTop > 1;
      const below = scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1;
      setMore(above && below ? "both" : above ? "above" : below ? "below" : undefined);
    };
    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [layout, step]);

  // After Back, Next or a step, focus lands on the new question's first option.
  useEffect(() => {
    const index = focusAfterStep.current;
    if (index === undefined) return;
    focusAfterStep.current = undefined;
    form.current
      ?.querySelector<HTMLElement>(
        `[data-question-index="${index}"] :is([role="radio"], input[type="checkbox"]):not(:disabled)`,
      )
      ?.focus();
  });

  const goTo = (index: number) => {
    const next = Math.min(Math.max(index, 0), questions.length - 1);
    focusAfterStep.current = next;
    setStep(next);
    setAnnouncement(`Question ${next + 1} of ${questions.length}`);
    if (!paged)
      form.current
        ?.querySelector(`[data-question-index="${next}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
  };

  const chooseLayout = (next: QuestionnaireLayout) => {
    if (next === layout) return;
    rememberLayout(next);
    setLayout(next);
  };

  const blocked = files.find(
    (entry) =>
      fileRefusal(entry.file, target) !== undefined ||
      !answers.find((answer) => answer.questionId === entry.questionId)?.customAnswer?.trim(),
  );
  const addFiles = (questionId: string, additions: ReadonlyArray<File>) => {
    if (busy || target === undefined || submitting.current) return;
    const staged = stageQuestionFiles(questionId, additions, target, files.length);
    if (typeof staged === "string") {
      setNotice(staged);
      return;
    }
    setNotice(undefined);
    draft.setDraft((current) => ({ ...current, files: [...current.files, ...staged] }));
  };

  const send = async (textOnly = false) => {
    if (!textOnly && blocked !== undefined) return;
    if (busy || !valid || submitting.current || sent !== undefined) return;
    submitting.current = true;
    setSending(true);
    setNotice(undefined);
    try {
      let attachments: ReadonlyArray<HarnessQuestionFile> = [];
      if (!textOnly && files.length > 0) {
        if (target === undefined || props.draftIdentity === undefined) return;
        const prepared = await prepareQuestionFiles(
          files,
          target.threadId,
          target.requestId ?? props.draftIdentity.requestId,
        );
        if (typeof prepared === "string") {
          setNotice(prepared);
          return;
        }
        attachments = prepared;
      }
      const result =
        attachments.length === 0
          ? await props.onAnswer(encoded)
          : await props.onAnswer(encoded, attachments);
      if (result === false)
        setNotice("The answers were not accepted. Review the thread status and try again.");
      else if (typeof result === "object" && "refused" in result) setNotice(result.refused);
      else {
        draft.clear();
        setSent({
          answer: encoded,
          files: typeof result === "object" ? result.acceptedFiles : [],
        });
      }
    } catch {
      setNotice(
        "The answers could not be confirmed. Your draft is kept. Check the connection before trying again.",
      );
    } finally {
      submitting.current = false;
      setSending(false);
    }
  };

  if (sent !== undefined)
    return (
      <QuestionnaireSummary
        prompt={props.prompt}
        questionnaire={props.questionnaire}
        answer={sent.answer}
        files={sent.files}
        validateAnswer={props.validateAnswer}
      />
    );
  // A lone question that is its own title is said once: the legend stays for
  // assistive technology, the eye reads the title.
  const titleIsQuestion = questions.length === 1 && questions[0]?.prompt === props.prompt;
  // A provider's set arrives titled by every question's header in a row
  // ("Layout · Checks · Approval"), which each question then repeats; the
  // card names the set by its size instead.
  const headers = questions.flatMap((question) =>
    question.header === undefined ? [] : [question.header],
  );
  const titleListsHeaders =
    questions.length > 1 &&
    headers.length === questions.length &&
    props.prompt === headers.join(" · ");
  // One at a time, the question shown is the title, and what the set as a whole
  // was called stands under it unless it only repeats the headers.
  const shown = paged ? questions[step] : undefined;
  const title =
    shown !== undefined
      ? shown.prompt
      : titleListsHeaders
        ? `${questions.length} questions`
        : props.prompt;
  // Beside a lone question its short header, which its hidden legend already
  // says aloud, and under a set shown whole how many are answered.
  const loneHeader = titleIsQuestion ? questions[0]?.header : undefined;
  const reason: ReactNode =
    shown !== undefined ? (
      titleListsHeaders ? undefined : (
        props.prompt
      )
    ) : questions.length > 1 ? (
      `${answeredCount} of ${questions.length} answered`
    ) : loneHeader === undefined ? undefined : (
      <span aria-hidden="true">{loneHeader}</span>
    );
  const onLastStep = !paged || step === questions.length - 1;
  const commentField =
    props.questionnaire.allowComment === false ? null : (
      <OpeningField
        busy={busy}
        label="Anything to add?"
        mark={null}
        open={opened.has("\u0000comment") || comment !== ""}
        onOpen={(open) => setOpened(toggled(opened, "\u0000comment", open))}
        rows={2}
        value={comment}
        onChange={setComment}
      />
    );

  return (
    <form
      aria-label="Questionnaire"
      className={`ask-card questionnaire${props.className === undefined ? "" : ` ${props.className}`}`}
      hidden={place?.hidden}
      data-ask-kind="question"
      data-layout={paged ? "paged" : "all"}
      {...(props.requestId === undefined ? {} : { "data-ask-request-id": props.requestId })}
      {...(props.requestKind === undefined ? {} : { "data-ask-request-kind": props.requestKind })}
      {...(props.childRunId === undefined ? {} : { "data-ask-child-run-id": props.childRunId })}
      noValidate
      onKeyDown={(event: KeyboardEvent<HTMLFormElement>) => {
        // One question at a time: its numbers answer it wherever in the card
        // focus is, Next and the steps included. A key never sends.
        if (!paged) return;
        const shown = form.current?.querySelector<HTMLElement>(`[data-question-index="${step}"]`);
        if (shown !== null && shown !== undefined) chooseByNumberWithin(shown, event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      ref={form}
    >
      <AskCardHead
        aside={
          switchable ? (
            <OctantToggleGroup<QuestionnaireLayout>
              aria-label="Show questions"
              className="questionnaire__layout"
              onValueChange={(value) => {
                const next = value[0];
                if (next !== undefined) chooseLayout(next);
              }}
              value={[paged ? "paged" : "all"]}
            >
              <OctantTooltip compact label="One at a time">
                <OctantToggleGroupItem aria-label="One at a time" value="paged">
                  <Square size={16} />
                </OctantToggleGroupItem>
              </OctantTooltip>
              <OctantTooltip compact label="All at once">
                <OctantToggleGroupItem aria-label="All at once" value="all">
                  <Rows2 size={16} />
                </OctantToggleGroupItem>
              </OctantTooltip>
            </OctantToggleGroup>
          ) : undefined
        }
        kind="question"
        meta={props.meta}
        place={place}
        question={title}
        reason={reason}
      />
      <div className="ask-card__body">
        <p className="visually-hidden" role="status">
          {announcement}
        </p>
        {/* The questions scroll inside the card, so its Send stays in view. */}
        <div className="questionnaire__body" data-more={more} ref={body}>
          {questions.map((question, index) => {
            if (paged && index !== step) return null;
            const answer = answerOf(question);
            const written = answer?.customAnswer ?? "";
            // A written answer that says something is the question's answer; the
            // validator refuses one sent beside chosen options.
            const writing = written.trim() !== "";
            const selected = writing ? [] : (answer?.selectedOptionIds ?? []);
            const max = question.maxSelections ?? question.options.length;
            const single = question.selection === "single";
            const choose = (selectedOptionIds: ReadonlyArray<string>) =>
              update({ questionId: question.id, selectedOptionIds });
            const optionText = (option: (typeof question.options)[number], optionIndex: number) => (
              <>
                <span className="questionnaire__option-text">
                  <span className="questionnaire__option-name">
                    <span className="provider-question-card__option-label">{option.label}</span>
                    {/* The space keeps the tag a separate word in the option's name; flex draws none. */}
                    {option.recommended === true ? " " : null}
                    {option.recommended === true ? (
                      <OctantBadge variant="accent">Recommended</OctantBadge>
                    ) : null}
                  </span>
                  {option.description === undefined ? null : (
                    <span className="provider-question-card__option-description questionnaire__option-description">
                      {option.description}
                    </span>
                  )}
                </span>
                {single ? (
                  <OptionCheck />
                ) : paged || questions.length === 1 ? (
                  <OptionKey index={optionIndex} />
                ) : null}
              </>
            );
            return (
              <fieldset
                className="questionnaire__question"
                data-question-index={index}
                onDragOver={(event) => {
                  if (props.page === true || !event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onDrop={(event) => {
                  if (props.page === true || !event.dataTransfer.files.length) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (target === undefined || question.allowCustom === false)
                    setNotice("This question accepts text only.");
                  else addFiles(question.id, Array.from(event.dataTransfer.files));
                }}
                onPaste={(event) => {
                  if (props.page === true) return;
                  const pasted = collectPastedImages(event.clipboardData, {
                    allowedMediaTypes: target?.imageMediaTypes ?? QUESTION_IMAGES,
                    maxBytes: MAX_HARNESS_QUESTION_IMAGE_BYTES,
                  });
                  if (pasted.files.length === 0 && pasted.rejected.length === 0) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (target === undefined || question.allowCustom === false)
                    setNotice(
                      "This question accepts text only. Describe the image in your answer.",
                    );
                  else if (pasted.rejected[0] !== undefined) setNotice(pasted.rejected[0].reason);
                  else addFiles(question.id, pasted.files);
                }}
                disabled={busy}
                key={question.id}
              >
                <legend className={titleIsQuestion || paged ? "visually-hidden" : undefined}>
                  {question.header === undefined ? null : (
                    <span className="questionnaire__header">{question.header}</span>
                  )}{" "}
                  <span className="questionnaire__prompt">{question.prompt}</span>
                </legend>
                {/* The radio's round mark already says "one"; only a limit on
                  several choices is worth a line of its own. */}
                <p
                  className={
                    single
                      ? "visually-hidden"
                      : "provider-question-card__progress questionnaire__hint"
                  }
                  id={`${id}-${index}-help`}
                >
                  {selectionHint(question)}
                </p>
                {single ? (
                  <OctantRadioGroup
                    aria-describedby={`${id}-${index}-help`}
                    aria-label={question.prompt}
                    className="provider-question-card__choices questionnaire__choices"
                    disabled={busy}
                    numberShortcuts
                    onValueChange={(next) => choose([next])}
                    value={selected[0] ?? ""}
                  >
                    {question.options.map((option, optionIndex) => (
                      <OctantRadioGroupItem
                        className="questionnaire__option"
                        key={option.id}
                        size={null}
                        value={option.id}
                        variant="bare"
                      >
                        {paged || questions.length === 1 ? (
                          <OptionMark index={optionIndex} />
                        ) : (
                          <span aria-hidden="true" className="questionnaire__mark" />
                        )}
                        {optionText(option, optionIndex)}
                      </OctantRadioGroupItem>
                    ))}
                  </OctantRadioGroup>
                ) : (
                  <div
                    className="provider-question-card__choices questionnaire__choices"
                    role="group"
                    aria-label={question.prompt}
                    aria-describedby={`${id}-${index}-help`}
                    onKeyDown={chooseByNumber}
                  >
                    {question.options.map((option, optionIndex) => {
                      const checked = selected.includes(option.id);
                      return (
                        <label
                          className="questionnaire__option"
                          data-checked={checked ? "" : undefined}
                          data-disabled={!checked && selected.length >= max ? "" : undefined}
                          key={option.id}
                        >
                          <OctantCheckbox
                            checked={checked}
                            // Toggled against the draft as it is now, not as
                            // this render saw it: two ticks before the next
                            // render kept only the second.
                            onChange={() =>
                              setAnswers((current) =>
                                current.map((entry) => {
                                  if (entry.questionId !== question.id) return entry;
                                  const now =
                                    (entry.customAnswer ?? "").trim() === ""
                                      ? entry.selectedOptionIds
                                      : [];
                                  return {
                                    questionId: question.id,
                                    selectedOptionIds: now.includes(option.id)
                                      ? now.filter((value) => value !== option.id)
                                      : [...now, option.id],
                                  };
                                }),
                              )
                            }
                            disabled={!checked && selected.length >= max}
                          />
                          {optionText(option, optionIndex)}
                        </label>
                      );
                    })}
                  </div>
                )}
                {question.allowCustom === false ? null : (
                  <OpeningField
                    busy={busy}
                    label="Your own answer"
                    mark={!single ? "check" : paged || questions.length === 1 ? "written" : "radio"}
                    marked={writing}
                    open={
                      opened.has(question.id) ||
                      written !== "" ||
                      files.some((entry) => entry.questionId === question.id)
                    }
                    onOpen={(open) => setOpened(toggled(opened, question.id, open))}
                    opener="Other…"
                    rows={1}
                    value={written}
                    onChange={(text) =>
                      update({
                        questionId: question.id,
                        selectedOptionIds:
                          text.trim() === "" ? (answer?.selectedOptionIds ?? []) : [],
                        ...(text === "" ? {} : { customAnswer: text }),
                      })
                    }
                  />
                )}
                {!target &&
                props.page !== true &&
                question.allowCustom !== false &&
                (opened.has(question.id) || written.length > 0) ? (
                  <p className="questionnaire__hint">This question accepts text only.</p>
                ) : null}
                {question.allowCustom === false ||
                (!target?.kinds.length && files.length === 0) ? null : (
                  <QuestionFiles
                    busy={busy}
                    drafts={files}
                    onAdd={(additions) => addFiles(question.id, additions)}
                    onRemove={(id) => {
                      setNotice(undefined);
                      draft.setDraft((current) => ({
                        ...current,
                        files: current.files.filter((entry) => entry.id !== id),
                      }));
                    }}
                    prompt={question.prompt}
                    questionId={question.id}
                    target={target}
                  />
                )}
              </fieldset>
            );
          })}
          {onLastStep ? commentField : null}
        </div>
      </div>
      {/* The count at the foot's start, the answers at its end: the way out,
          then Back, then the one that moves on. */}
      <div className="ask-card__foot">
        {/* Where the set stands, as a count: a row of dots read as a loading
            sign. Back and Next reach every question. */}
        {paged ? (
          <span className="questionnaire__count">
            <span className="visually-hidden">Question </span>
            {`${step + 1} of ${questions.length}`}
          </span>
        ) : null}
        <div className="ask-card__answers">
          {props.onDismiss === undefined ? null : (
            <AskAnswer disabled={busy} onClick={props.onDismiss} tone="way-out">
              Dismiss
            </AskAnswer>
          )}
          {paged && step > 0 ? (
            <AskAnswer disabled={busy} movesStep onClick={() => goTo(step - 1)} tone="quiet">
              Back
            </AskAnswer>
          ) : null}
          {onLastStep && files.length > 0 ? (
            <AskAnswer disabled={!valid || busy} onClick={() => void send(true)} tone="quiet">
              Send text only
            </AskAnswer>
          ) : null}
          {onLastStep ? (
            <AskAnswer
              disabled={!valid || busy || blocked !== undefined}
              key="send"
              tone="proceed"
              type="submit"
            >
              {sending ? "Sending answers…" : (props.submitLabel ?? "Send answers")}
            </AskAnswer>
          ) : (
            <AskAnswer
              disabled={busy}
              key="next"
              movesStep
              onClick={() => goTo(step + 1)}
              tone="proceed"
            >
              Next
            </AskAnswer>
          )}
        </div>
      </div>
      {notice !== undefined ? (
        <AskCardError>{notice}</AskCardError>
      ) : blocked === undefined ? null : (
        <AskCardError>
          {fileRefusal(blocked.file, target) ?? `Write an answer for ${blocked.name} or remove it.`}
        </AskCardError>
      )}
    </form>
  );
}

function toggled(set: ReadonlySet<string>, key: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(key);
  else next.delete(key);
  return next;
}

/**
 * A field that waits behind a quiet row ("Other…", "Anything to add?") and
 * opens in its place when pressed: one line that grows to about three. Left
 * empty, it closes again when focus leaves it; with words in it, it stays.
 */
function OpeningField(props: {
  readonly label: string;
  /** The row's words when closed; the field's own name when absent. */
  readonly opener?: string;
  /** Its place in the options' first column: their mark, or a pencil beside numbered ones. */
  readonly mark: "radio" | "check" | "written" | null;
  readonly marked?: boolean;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly rows: number;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly busy: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const focusOnOpen = useRef(false);
  useEffect(() => {
    if (props.open && focusOnOpen.current) {
      focusOnOpen.current = false;
      field.current?.focus();
    }
  }, [props.open]);
  const mark: ReactNode =
    props.mark === null ? null : props.mark === "written" ? (
      <span
        aria-hidden="true"
        className="questionnaire__number"
        data-checked={props.marked === true ? "" : undefined}
      >
        <Pencil size={16} />
      </span>
    ) : (
      <span
        aria-hidden="true"
        className="questionnaire__mark"
        data-checked={props.marked === true ? "" : undefined}
        data-shape={props.mark}
      />
    );
  if (!props.open)
    return (
      <OctantButton
        className="questionnaire__option questionnaire__opener"
        data-plain={props.mark === null ? "" : undefined}
        disabled={props.busy}
        onClick={() => {
          focusOnOpen.current = true;
          props.onOpen(true);
        }}
        size={null}
        type="button"
        variant="bare"
      >
        {mark}
        <span className="questionnaire__option-text">{props.opener ?? props.label}</span>
      </OctantButton>
    );
  return (
    <div
      className="questionnaire__option questionnaire__field"
      data-plain={props.mark === null ? "" : undefined}
    >
      {mark}
      <OctantTextarea
        aria-label={props.label}
        disabled={props.busy}
        maxLength={2_000}
        onBlur={() => props.onOpen(false)}
        onChange={(event) => props.onChange(event.target.value)}
        placeholder={props.opener === undefined ? "Optional" : "Write an answer no option covers"}
        ref={field}
        rows={props.rows}
        value={props.value}
      />
    </div>
  );
}
