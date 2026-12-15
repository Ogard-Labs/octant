import { useContext, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Image, Keyboard, Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  MAX_HARNESS_QUESTION_FILES,
  type HarnessQuestionFile,
  type Questionnaire,
  type QuestionnaireResponse,
} from "@octant/contracts";
import {
  acceptsQuestionFile,
  pickQuestionFile,
  type QuestionFileContext,
  type QuestionFileSource,
} from "../approvals/questionFile";
import { radii, useTheme, withAlpha } from "../../design-system";
import {
  chooseQuestionnaireOption,
  emptyQuestionnaireDraft,
  forgetQuestionnaireDraft,
  heldQuestionnaireDraft,
  holdQuestionnaireDraft,
  plainAnswerOf,
  plainQuestionnaire,
  questionnaireResponseOf,
  writeQuestionnaireAnswer,
  writtenAnswerTakesOver,
  type QuestionnaireDraft,
} from "../approvals/questionnaireDraft";
import { useQuestionnaireLayout } from "../approvals/questionnaireLayout";
import { MOBILE_COPY } from "../copy";
import { hapticSelect } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { useKeyboardHeight } from "../ui/KeyboardRoom";
import { ShownAskContext } from "./AskSlot";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { AskCard, AskCardHead } from "./AskCard";

/**
 * What the card answers: a questionnaire, answered with its whole response,
 * or one plain question, answered with the chosen option's words or the
 * person's own.
 */
export type QuestionCardAsk =
  | { readonly kind: "questionnaire"; readonly questionnaire: Questionnaire }
  | { readonly kind: "plain"; readonly prompt: string; readonly options: ReadonlyArray<string> };

/** The answer the card hands its surface to send: a full response, or plain words. */
export type QuestionCardAnswer =
  | {
      readonly kind: "questionnaire";
      readonly response: QuestionnaireResponse;
      readonly attachments?: ReadonlyArray<HarnessQuestionFile>;
    }
  | { readonly kind: "plain"; readonly words: string };

/** A questionnaire response is sent as its JSON text wherever the host takes text. */
export function questionCardAnswerText(answer: QuestionCardAnswer): string {
  return answer.kind === "plain" ? answer.words : JSON.stringify(answer.response);
}

export interface QuestionnaireCardProps {
  /** The exact request this card answers; the unsent draft is held under it. */
  readonly draftKey: string;
  /** What the agent needs, as the host titles the ask. */
  readonly title: string;
  readonly ask: QuestionCardAsk;
  readonly fileContext?: QuestionFileContext | undefined;
  /** Who asked, when it is not the thread's own agent (a subagent, say). */
  readonly source?: string | undefined;
  readonly watchingOnly: boolean;
  /**
   * Sends the answer. Resolves to nothing once the host took it, or to the
   * sentence to show when it did not; the draft stays for another try.
   */
  readonly onSend: (answer: QuestionCardAnswer) => Promise<string | undefined>;
  /** Ends the ask without an answer, where the mode offers that. */
  readonly onDismiss?: (() => Promise<string | undefined>) | undefined;
  /** Drawn inside another card, so it takes no outer margin of its own. */
  readonly embedded?: boolean;
  readonly testID?: string;
}

function questionnaireOf(ask: QuestionCardAsk): Questionnaire {
  return ask.kind === "questionnaire"
    ? ask.questionnaire
    : plainQuestionnaire(ask.prompt, ask.options);
}

/**
 * The draft for this exact request and definition, read from and written to
 * the in-memory hold so it survives leaving the screen. A new definition
 * under the same key starts over.
 */
function useHeldDraft(key: string, questionnaire: Questionnaire) {
  const bound = `${key}\n${JSON.stringify(questionnaire)}`;
  const initial = () =>
    heldQuestionnaireDraft(key, questionnaire) ?? emptyQuestionnaireDraft(questionnaire);
  const [state, setState] = useState(() => ({ bound, draft: initial() }));
  const draft = state.bound === bound ? state.draft : initial();
  if (state.bound !== bound) setState({ bound, draft });
  const update = (change: (current: QuestionnaireDraft) => QuestionnaireDraft) => {
    const next = change(draft);
    holdQuestionnaireDraft(key, questionnaire, next);
    setState({ bound, draft: next });
  };
  const reset = () => {
    forgetQuestionnaireDraft(key);
    setState({ bound, draft: emptyQuestionnaireDraft(questionnaire) });
  };
  return { bound, draft, update, reset };
}

/** Whether a question has an answer in the draft: a choice or written words. */
function answered(draft: QuestionnaireDraft, question: Questionnaire["questions"][number]) {
  const entry = draft.answers.find((item) => item.questionId === question.id);
  return entry !== undefined && (entry.written.trim() !== "" || entry.selectedOptionIds.length > 0);
}

/**
 * One card for everything an agent asks at once, on every mode's thread:
 * what it needs, each question under its short header with its options as
 * quiet rows, an Other… row that opens a field for a written answer, and one
 * Send that answers them all. A set of several shows one question at a time
 * with Back and Next unless the person chose to see them all (maintainer
 * request, 2026-11-29). Choosing only edits the draft.
 */
export function QuestionnaireCard(props: QuestionnaireCardProps) {
  const { colors } = useTheme();
  const questionnaire = questionnaireOf(props.ask);
  const { bound, draft, update, reset } = useHeldDraft(props.draftKey, questionnaire);
  const [sending, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const busy = sending || picking;
  const busyRef = useRef(false);
  const [note, setNote] = useState<string>();
  const [chosenLayout, chooseLayout] = useQuestionnaireLayout();
  const questions = questionnaire.questions;
  const several = questions.length > 1;
  // A phone is narrow: one question at a time unless the person chose all.
  const paged = several && (chosenLayout ?? "paged") === "paged";
  // A draft brought back opens on the first question still unanswered.
  const [stepState, setStep] = useState(() =>
    Math.max(
      0,
      questions.findIndex((question) => !answered(draft, question)),
    ),
  );
  const step = Math.min(stepState, questions.length - 1);
  // Fields the person opened; one with words in it stays open by itself.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const open = (questionId: string, on: boolean) =>
    setOpened((current) => {
      const next = new Set(current);
      if (on) next.add(questionId);
      else next.delete(questionId);
      return next;
    });

  const [jumpOpen, setJumpOpen] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [focused, setFocused] = useState<number | "comment">();
  const keyboardHeight = useKeyboardHeight();
  const editing = focused !== undefined && keyboardHeight > 0;
  const reportFocus = useContext(ShownAskContext)?.onAnswerFocus;
  // Keep hardware shortcuts out of the composer too, but only reclaim space
  // for a software keyboard. Android Back can hide it without blurring.
  useEffect(() => {
    if (focused === undefined || reportFocus === undefined) return;
    reportFocus(editing ? "keyboard" : "field");
    return () => reportFocus(undefined);
  }, [focused, editing, reportFocus]);
  const finishEditing = () => {
    Keyboard.dismiss();
    setFocused(undefined);
  };

  const response = questionnaireResponseOf(questionnaire, draft);
  const answer: QuestionCardAnswer | undefined =
    props.ask.kind === "plain"
      ? (() => {
          const words = plainAnswerOf(props.ask.options, draft);
          return words === undefined ? undefined : { kind: "plain", words };
        })()
      : response === undefined
        ? undefined
        : { kind: "questionnaire", response };

  const files = draft.files ?? [];
  const context = props.ask.kind === "questionnaire" ? props.fileContext : undefined;
  const fileProblem = files.some(
    ({ file }) =>
      context === undefined ||
      file.threadId !== context.threadId ||
      file.requestId !== context.requestId ||
      !acceptsQuestionFile(context, file.mediaType),
  )
    ? MOBILE_COPY.questionFileUnavailable
    : files.some(
          ({ file }) =>
            !draft.answers.some(
              (item) => item.questionId === file.questionId && item.written.trim() !== "",
            ),
        )
      ? MOBILE_COPY.questionFileNeedsWords
      : undefined;
  const canSend = !busy && answer !== undefined && fileProblem === undefined;
  const [fileNote, setFileNote] = useState<{ questionId: string; message: string }>();
  // A picker can outlive its card or return after the host replaced the question.
  const active = useRef<string | undefined>(undefined);
  useEffect(() => {
    active.current = props.watchingOnly ? undefined : bound;
    return () => {
      active.current = undefined;
    };
  }, [bound, props.watchingOnly]);
  const pick = async (questionId: string, source: QuestionFileSource) => {
    if (busyRef.current || active.current !== bound || context === undefined) return;
    if (files.length >= MAX_HARNESS_QUESTION_FILES) {
      setFileNote({
        questionId,
        message: MOBILE_COPY.questionFileLimit(MAX_HARNESS_QUESTION_FILES),
      });
      return;
    }
    busyRef.current = true;
    setPicking(true);
    setFileNote(undefined);
    try {
      const result = await pickQuestionFile(context, questionId, source);
      if (active.current !== bound || result === undefined) return;
      if (typeof result === "string") setFileNote({ questionId, message: result });
      else update((current) => ({ ...current, files: [...files, result] }));
    } catch {
      if (active.current === bound) setFileNote({ questionId, message: MOBILE_COPY.attachFailed });
    } finally {
      busyRef.current = false;
      setPicking(false);
    }
  };

  const act = async (send: () => Promise<string | undefined>, sent: () => void) => {
    if (props.watchingOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const refusal = await send();
      setNote(refusal);
      if (refusal === undefined) sent();
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const goTo = (index: number) => {
    const next = Math.min(Math.max(index, 0), questions.length - 1);
    setJumpOpen(false);
    if (focused !== undefined) finishEditing();
    if (next === step) return;
    setStep(next);
    hapticSelect();
    AccessibilityInfo.announceForAccessibility(
      MOBILE_COPY.questionStepSpoken(next + 1, questions.length),
    );
  };

  // Provider-generated titles often repeat the current prompt or list each
  // header. Keep additional context, but never present those words twice.
  const title = props.title.trim();
  const repeats =
    (title === questions[0]?.prompt.trim() && !several) ||
    (questions.every((question) => question.header !== undefined) &&
      title === questions.map((question) => question.header).join(" · "));
  const label = repeats || title === "" ? undefined : title;
  const progress = MOBILE_COPY.questionStepSpoken(step + 1, questions.length);
  const onLastStep = !paged || step === questions.length - 1;
  const sendLabel = several ? MOBILE_COPY.workQuestionSendAnswers : MOBILE_COPY.questionSendAnswer;

  return (
    <AskCard
      accessibilityLabel={title}
      embedded={props.embedded}
      testID={props.testID ?? "mobile-questionnaire"}
    >
      <AskCardHead kind="question" label={label} embedded={props.embedded} />
      {props.source === undefined ? null : (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {props.source}
        </Text>
      )}
      {several && !editing ? (
        <View style={styles.layout}>
          {paged ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={progress}
              accessibilityHint="Choose a question"
              accessibilityState={{ expanded: jumpOpen }}
              onPress={() => setJumpOpen(!jumpOpen)}
              style={styles.progress}
            >
              <Text
                style={[mobileTypography.caption, styles.label, { color: colors.textSecondary }]}
              >
                {progress}
              </Text>
              <Icon
                name={jumpOpen ? "chevron-up" : "chevron-down"}
                size={14}
                color={colors.textSecondary}
              />
            </Pressable>
          ) : (
            <Text style={[mobileTypography.caption, styles.label, { color: colors.textSecondary }]}>
              {MOBILE_COPY.questionsAnswered(
                questions.filter((q) => answered(draft, q)).length,
                questions.length,
              )}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setJumpOpen(false);
              chooseLayout(paged ? "all" : "paged");
            }}
            style={styles.quiet}
            testID={paged ? "mobile-questionnaire-layout-all" : "mobile-questionnaire-layout-paged"}
          >
            <Text style={[mobileTypography.detail, { color: colors.textPrimary }]}>
              {paged ? MOBILE_COPY.questionLayoutAll : MOBILE_COPY.questionLayoutPaged}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {paged && jumpOpen && !editing ? (
        <View accessibilityLabel={MOBILE_COPY.questionSteps} accessibilityRole="tablist">
          {questions.map((question, index) => {
            const done = answered(draft, question);
            const name = question.header ?? question.prompt;
            return (
              <Pressable
                key={question.id}
                accessibilityLabel={MOBILE_COPY.questionStepLabel(
                  index + 1,
                  questions.length,
                  name,
                  done,
                )}
                accessibilityRole="tab"
                accessibilityState={{ selected: index === step }}
                aria-selected={index === step}
                onPress={() => goTo(index)}
                style={[styles.option, index === step ? { backgroundColor: colors.control } : null]}
              >
                <Icon
                  name={done ? "checkmark-circle-outline" : "ellipse-outline"}
                  size={18}
                  color={colors.textSecondary}
                />
                <Text
                  style={[mobileTypography.detail, styles.label, { color: colors.textPrimary }]}
                >
                  {index + 1}. {name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {questions.map((question, questionIndex) => {
        if (paged && questionIndex !== step) return null;
        if (editing && focused !== questionIndex) {
          if (focused !== "comment" || (!paged && several)) return null;
          return (
            <Text
              key={question.id}
              accessibilityRole="header"
              style={[mobileTypography.title, { color: colors.textStrong }]}
            >
              {question.prompt}
            </Text>
          );
        }
        const entry = draft.answers.find((item) => item.questionId === question.id);
        const written = writtenAnswerTakesOver(draft, question);
        const selected = written ? [] : (entry?.selectedOptionIds ?? []);
        const max =
          question.maxSelections ?? (question.selection === "single" ? 1 : question.options.length);
        const role = question.selection === "single" ? "radio" : "checkbox";
        const name = question.header ?? question.prompt;
        // With no options a question is answered in words alone, so its field
        // is simply there; otherwise it waits behind Other….
        const attached = files.filter(({ file }) => file.questionId === question.id);
        const canAttach = context !== undefined && context.kinds.length > 0;
        const fieldOpen =
          attached.length > 0 ||
          question.options.length === 0 ||
          opened.has(question.id) ||
          (entry?.written ?? "") !== "";
        return (
          <View
            key={question.id}
            style={[
              styles.question,
              paged || editing || questionIndex === 0
                ? null
                : { borderTopColor: colors.border, ...styles.divided },
            ]}
          >
            {question.header === undefined ||
            question.header === question.prompt ||
            editing ? null : (
              <Text
                style={[mobileTypography.caption, styles.header, { color: colors.textSecondary }]}
              >
                {question.header}
              </Text>
            )}
            <Text
              accessibilityRole="header"
              style={[mobileTypography.title, { color: colors.textStrong }]}
            >
              {question.prompt}
            </Text>
            {question.options.length === 0 || question.selection === "single" ? null : (
              <Text style={[mobileTypography.meta, { color: colors.textSecondary }]}>
                {MOBILE_COPY.workQuestionChooseSeveral(question.minSelections ?? 1, max)}
              </Text>
            )}
            <View
              accessibilityHint={
                question.options.length === 0 || question.selection !== "single"
                  ? undefined
                  : MOBILE_COPY.workQuestionChooseOne
              }
              accessibilityLabel={name}
              accessibilityRole={question.selection === "single" ? "radiogroup" : "list"}
              style={styles.choices}
            >
              {question.options.map((option) => {
                if (editing) return null;
                const checked = selected.includes(option.id);
                const atLimit =
                  role === "checkbox" && !checked && selected.length >= max && !written;
                return (
                  <OptionRow
                    checked={checked}
                    description={option.description}
                    disabled={props.watchingOnly || busy || atLimit}
                    key={option.id}
                    label={option.label}
                    onPress={() =>
                      update((current) => chooseQuestionnaireOption(current, question, option.id))
                    }
                    recommended={option.recommended === true}
                    role={role}
                  />
                );
              })}
              {props.watchingOnly || question.allowCustom === false ? null : fieldOpen ? (
                <View style={styles.fieldRow}>
                  {question.options.length === 0 ? null : <Mark checked={written} role={role} />}
                  <TextInput
                    accessibilityHint={
                      question.options.length === 0 ? undefined : MOBILE_COPY.questionWrittenHint
                    }
                    accessibilityLabel={MOBILE_COPY.questionWrittenLabel(
                      several ? name : undefined,
                    )}
                    autoFocus={opened.has(question.id) && (entry?.written ?? "") === ""}
                    editable={!busy}
                    maxLength={2_000}
                    multiline
                    onFocus={() => setFocused(questionIndex)}
                    onBlur={() => {
                      setFocused((current) => (current === questionIndex ? undefined : current));
                      if (!canAttach) open(question.id, false);
                    }}
                    onChangeText={(text) =>
                      update((current) => writeQuestionnaireAnswer(current, question, text))
                    }
                    placeholder={MOBILE_COPY.questionWrittenPlaceholder}
                    placeholderTextColor={colors.textSecondary}
                    style={[
                      styles.input,
                      { color: colors.textPrimary, borderColor: colors.hairlineStrong },
                    ]}
                    value={entry?.written ?? ""}
                  />
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => open(question.id, true)}
                  style={styles.option}
                  testID="mobile-questionnaire-other"
                >
                  <Mark checked={false} role={role} />
                  <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
                    {MOBILE_COPY.questionOther}
                  </Text>
                </Pressable>
              )}
            </View>
            {editing ||
            props.ask.kind !== "questionnaire" ||
            props.watchingOnly ||
            question.allowCustom === false ||
            !fieldOpen ? null : (
              <>
                {attached.map((item, index) => (
                  <View style={styles.fieldRow} key={index}>
                    {item.excerpt === undefined ? (
                      <Image
                        accessibilityLabel={MOBILE_COPY.attachmentPreview(item.file.displayName)}
                        source={{ uri: `data:${item.file.mediaType};base64,${item.file.data}` }}
                        style={styles.thumbnail}
                      />
                    ) : null}
                    <View style={styles.optionText}>
                      <Text
                        accessibilityLabel={MOBILE_COPY.questionFileAttached(
                          item.file.displayName,
                          name,
                        )}
                        style={[mobileTypography.caption, { color: colors.textPrimary }]}
                      >
                        {item.file.displayName}
                      </Text>
                      {item.excerpt === undefined ? null : (
                        <Text
                          numberOfLines={3}
                          style={[mobileTypography.meta, { color: colors.textSecondary }]}
                        >
                          {item.excerpt}
                        </Text>
                      )}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={MOBILE_COPY.questionFileRemove(
                        item.file.displayName,
                        name,
                      )}
                      disabled={busy}
                      onPress={() => {
                        setFileNote(undefined);
                        update((current) => ({
                          ...current,
                          files: files.filter((entry) => entry !== item),
                        }));
                      }}
                      style={styles.option}
                    >
                      <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                        Remove
                      </Text>
                    </Pressable>
                  </View>
                ))}
                {canAttach ? (
                  <View style={styles.fileActions}>
                    {(["file", "library", "paste"] as const).map((source) => {
                      if (source !== "file" && !context.kinds.includes("image")) return null;
                      const label =
                        source === "file"
                          ? MOBILE_COPY.attachFromFiles
                          : source === "library"
                            ? MOBILE_COPY.attachFromLibrary
                            : MOBILE_COPY.attachFromClipboard;
                      return (
                        <Pressable
                          accessibilityLabel={MOBILE_COPY.questionFileAction(label, name)}
                          accessibilityRole="button"
                          disabled={busy}
                          key={source}
                          onPress={() => void pick(question.id, source)}
                          style={styles.option}
                        >
                          <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                    {MOBILE_COPY.questionTextOnly}
                  </Text>
                )}
                {fileNote?.questionId !== question.id ? null : (
                  <Text
                    accessibilityRole="alert"
                    style={[mobileTypography.caption, { color: colors.textSecondary }]}
                  >
                    {fileNote.message}
                  </Text>
                )}
              </>
            )}
          </View>
        );
      })}
      {props.watchingOnly ||
      questionnaire.allowComment === false ||
      !onLastStep ||
      (editing && focused !== "comment") ? null : commentOpen || (draft.comment ?? "") !== "" ? (
        <TextInput
          accessibilityLabel={MOBILE_COPY.workQuestionComment}
          autoFocus={commentOpen && !draft.comment}
          editable={!busy}
          maxLength={2_000}
          multiline
          onFocus={() => setFocused("comment")}
          onBlur={() => {
            setFocused((current) => (current === "comment" ? undefined : current));
            setCommentOpen(false);
          }}
          onChangeText={(comment) => update((current) => ({ ...current, comment }))}
          placeholder={MOBILE_COPY.workQuestionComment}
          placeholderTextColor={colors.textSecondary}
          style={[styles.input, { color: colors.textPrimary, borderColor: colors.hairlineStrong }]}
          value={draft.comment}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={styles.option}
          onPress={() => setCommentOpen(true)}
        >
          <Icon name="add" size={18} color={colors.textSecondary} />
          <Text style={[mobileTypography.detail, { color: colors.textSecondary }]}>
            {MOBILE_COPY.questionAddComment}
          </Text>
        </Pressable>
      )}
      {props.watchingOnly ? null : (
        <>
          <View style={styles.actions}>
            {editing ? (
              <Pressable accessibilityRole="button" onPress={finishEditing} style={styles.quiet}>
                <Text style={[mobileTypography.detail, { color: colors.textSecondary }]}>
                  {focused !== "comment" &&
                  focused !== undefined &&
                  questions[focused]?.options.length
                    ? "Show choices"
                    : "Done"}
                </Text>
              </Pressable>
            ) : (
              <>
                {props.onDismiss === undefined ? null : (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => {
                      const dismiss = props.onDismiss;
                      if (dismiss !== undefined) void act(dismiss, reset);
                    }}
                    style={styles.quiet}
                    testID="mobile-questionnaire-dismiss"
                  >
                    <Text style={[mobileTypography.detail, { color: colors.textSecondary }]}>
                      {MOBILE_COPY.workQuestionDismiss}
                    </Text>
                  </Pressable>
                )}
              </>
            )}
            {!editing && paged && step > 0 ? (
              <Pressable
                accessibilityLabel={MOBILE_COPY.questionBack}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => goTo(step - 1)}
                style={[styles.secondary, { backgroundColor: colors.control }]}
                testID="mobile-questionnaire-back"
              >
                <Text style={[mobileTypography.rowLabel, { color: colors.textPrimary }]}>
                  {MOBILE_COPY.questionBack}
                </Text>
              </Pressable>
            ) : null}
            {onLastStep ? (
              <Pressable
                accessibilityLabel={sendLabel}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSend, busy }}
                disabled={!canSend}
                onPress={() => {
                  if (!canSend || answer === undefined) return;
                  const reply =
                    answer.kind === "questionnaire" && files.length > 0
                      ? { ...answer, attachments: files.map(({ file }) => file) }
                      : answer;
                  void act(() => props.onSend(reply), reset);
                }}
                style={[
                  styles.primary,
                  {
                    backgroundColor: colors.proceedFill,
                    opacity: canSend ? 1 : 0.5,
                  },
                ]}
                testID="mobile-questionnaire-submit"
              >
                <Text style={[mobileTypography.rowLabel, { color: colors.proceedLabel }]}>
                  {sending ? MOBILE_COPY.workQuestionSending : sendLabel}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityLabel={MOBILE_COPY.questionNext}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => goTo(step + 1)}
                style={[styles.primary, { backgroundColor: colors.proceedFill }]}
                testID="mobile-questionnaire-next"
              >
                <Text style={[mobileTypography.rowLabel, { color: colors.proceedLabel }]}>
                  {MOBILE_COPY.questionNext}
                </Text>
              </Pressable>
            )}
          </View>
          {fileProblem === undefined ? null : (
            <Text
              accessibilityLiveRegion="polite"
              style={[mobileTypography.caption, { color: colors.textSecondary }]}
            >
              {fileProblem}
            </Text>
          )}
          {!onLastStep || files.length === 0 || answer === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void act(() => props.onSend(answer), reset)}
              style={styles.quiet}
            >
              <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
                {MOBILE_COPY.questionSendTextOnly}
              </Text>
            </Pressable>
          )}
        </>
      )}
      {note === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={[mobileTypography.caption, { color: colors.textSecondary }]}
          testID="mobile-questionnaire-note"
        >
          {note}
        </Text>
      )}
    </AskCard>
  );
}

/** A choice's mark: the system's radio or checkbox glyph, the accent once chosen. */
function Mark(props: { readonly checked: boolean; readonly role: "radio" | "checkbox" }) {
  const { colors } = useTheme();
  return (
    <Icon
      color={props.checked ? colors.accent : colors.textTertiary}
      name={
        props.role === "radio"
          ? props.checked
            ? "radio-button-on"
            : "radio-button-off"
          : props.checked
            ? "checkbox"
            : "square-outline"
      }
      size={20}
    />
  );
}

/**
 * One option as a quiet row: the mark, its words, what it means under them,
 * and a quiet tag when the agent recommends it. Chosen reads in the mark's
 * shape and a light ink fill, never a coloured block, and a screen reader
 * hears the recommendation with the label.
 */
function OptionRow(props: {
  readonly label: string;
  readonly description?: string | undefined;
  readonly recommended: boolean;
  readonly checked: boolean;
  readonly role: "radio" | "checkbox";
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityHint={props.description}
      accessibilityLabel={
        props.recommended ? MOBILE_COPY.questionRecommendedOption(props.label) : props.label
      }
      accessibilityRole={props.role}
      accessibilityState={{ disabled: props.disabled }}
      aria-checked={props.checked}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.option,
        {
          backgroundColor: props.checked
            ? withAlpha(colors.textPrimary, 0.08)
            : pressed
              ? withAlpha(colors.textPrimary, 0.05)
              : "transparent",
          opacity: props.disabled && !props.checked ? 0.55 : 1,
        },
      ]}
    >
      <Mark checked={props.checked} role={props.role} />
      <View style={styles.optionText}>
        <View style={styles.optionTitle}>
          <Text style={[mobileTypography.body, styles.label, { color: colors.textPrimary }]}>
            {props.label}
          </Text>
          {props.recommended ? (
            <Text
              style={[
                mobileTypography.meta,
                styles.pill,
                {
                  color: colors.textSecondary,
                  backgroundColor: withAlpha(colors.textPrimary, 0.06),
                },
              ]}
            >
              {MOBILE_COPY.questionRecommended}
            </Text>
          ) : null}
        </View>
        {props.description === undefined ? null : (
          <Text style={[mobileTypography.detail, { color: colors.textSecondary }]}>
            {props.description}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  layout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: mobileSpacing.sm,
    flexWrap: "wrap",
  },
  progress: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: mobileSpacing.xs,
    maxWidth: "100%",
  },
  question: { gap: mobileSpacing.xs },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: mobileSpacing.xs },
  header: { fontWeight: "500" },
  choices: { gap: 2 },
  // 44pt rows: the smallest target a finger hits reliably.
  option: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: mobileSpacing.sm,
    paddingHorizontal: mobileSpacing.sm,
    paddingVertical: 6,
    borderRadius: radii.sm,
  },
  fieldRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: mobileSpacing.sm,
    paddingLeft: mobileSpacing.sm,
  },
  thumbnail: { width: 56, height: 56, borderRadius: radii.sm },
  fileActions: { flexDirection: "row", flexWrap: "wrap" },
  optionText: { flex: 1, gap: 2 },
  optionTitle: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  label: { flexShrink: 1 },
  pill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: radii.pill, overflow: "hidden" },
  input: {
    flex: 1,
    minHeight: 40,
    // About three lines, then it scrolls.
    maxHeight: 96,
    paddingHorizontal: mobileSpacing.sm,
    paddingVertical: mobileSpacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: mobileSpacing.sm,
    marginTop: mobileSpacing.xs,
  },
  primary: {
    flexGrow: 1,
    minHeight: 44,
    minWidth: "43%",
    maxWidth: "100%",
    paddingHorizontal: mobileSpacing.sm,
    paddingVertical: mobileSpacing.xs,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.md,
  },
  secondary: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: mobileSpacing.xs,
  },
  quiet: {
    minHeight: 44,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: mobileSpacing.xs,
  },
});
