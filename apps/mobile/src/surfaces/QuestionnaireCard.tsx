import { useRef, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import type { Questionnaire, QuestionnaireResponse } from "@octant/contracts";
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
import { SegmentedControl } from "../ui/SegmentedControl";
import { mobileSpacing, mobileTypography } from "../theme/tokens";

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
  | { readonly kind: "questionnaire"; readonly response: QuestionnaireResponse }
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
  return { draft, update, reset };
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
  const { draft, update, reset } = useHeldDraft(props.draftKey, questionnaire);
  const [busy, setBusy] = useState(false);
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
    if (next === step) return;
    setStep(next);
    hapticSelect();
    AccessibilityInfo.announceForAccessibility(
      MOBILE_COPY.questionStepSpoken(next + 1, questions.length),
    );
  };

  const single = questions.length === 1 ? questions[0] : undefined;
  // One question titled by its own prompt says it once.
  const titleRepeatsPrompt = single !== undefined && single.prompt.trim() === props.title.trim();
  // A provider's set arrives titled by its headers in a row ("Venue ·
  // Extras"), which each question then repeats; the card names it by its size.
  const headers = questions.flatMap((question) =>
    question.header === undefined ? [] : [question.header],
  );
  const title =
    several && headers.length === questions.length && props.title === headers.join(" · ")
      ? MOBILE_COPY.questionCount(questions.length)
      : props.title;
  const onLastStep = !paged || step === questions.length - 1;
  const sendLabel = several ? MOBILE_COPY.workQuestionSendAnswers : MOBILE_COPY.questionSendAnswer;

  return (
    <View
      accessibilityLabel={title}
      style={[
        styles.card,
        props.embedded === true ? styles.embedded : null,
        { borderColor: colors.border },
      ]}
      testID={props.testID ?? "mobile-questionnaire"}
    >
      <Text style={[mobileTypography.section, { color: colors.textSecondary }]}>
        {MOBILE_COPY.questionCardEyebrow(questions.length)}
      </Text>
      <Text
        accessibilityRole="header"
        style={[mobileTypography.title, { color: colors.textPrimary }]}
      >
        {title}
      </Text>
      {props.source === undefined ? null : (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {props.source}
        </Text>
      )}
      {several ? (
        <View style={styles.layout}>
          <SegmentedControl
            onSelect={chooseLayout}
            optionTestID={(id) => `mobile-questionnaire-layout-${id}`}
            options={[
              { id: "paged", label: MOBILE_COPY.questionLayoutPaged },
              { id: "all", label: MOBILE_COPY.questionLayoutAll },
            ]}
            selected={paged ? "paged" : "all"}
            testID="mobile-questionnaire-layout"
          />
        </View>
      ) : null}
      {questions.map((question, questionIndex) => {
        if (paged && questionIndex !== step) return null;
        const entry = draft.answers.find((item) => item.questionId === question.id);
        const written = writtenAnswerTakesOver(draft, question);
        const selected = written ? [] : (entry?.selectedOptionIds ?? []);
        const max =
          question.maxSelections ?? (question.selection === "single" ? 1 : question.options.length);
        const role = question.selection === "single" ? "radio" : "checkbox";
        const name = question.header ?? question.prompt;
        // With no options a question is answered in words alone, so its field
        // is simply there; otherwise it waits behind Other….
        const fieldOpen =
          question.options.length === 0 || opened.has(question.id) || (entry?.written ?? "") !== "";
        return (
          <View
            key={question.id}
            style={[
              styles.question,
              paged || questionIndex === 0
                ? null
                : { borderTopColor: colors.border, ...styles.divided },
            ]}
          >
            {question.header === undefined && !paged ? null : (
              <View style={styles.questionMeta}>
                <Text
                  style={[mobileTypography.meta, styles.header, { color: colors.textSecondary }]}
                >
                  {question.header ?? ""}
                </Text>
                {paged ? (
                  <Text style={[mobileTypography.meta, { color: colors.textSecondary }]}>
                    {MOBILE_COPY.questionStep(step + 1, questions.length)}
                  </Text>
                ) : null}
              </View>
            )}
            {titleRepeatsPrompt ? null : (
              <Text style={[mobileTypography.rowLabel, { color: colors.textPrimary }]}>
                {question.prompt}
              </Text>
            )}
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
                    onBlur={() => open(question.id, false)}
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
          </View>
        );
      })}
      {props.watchingOnly || questionnaire.allowComment === false || !onLastStep ? null : (
        <TextInput
          accessibilityLabel={MOBILE_COPY.workQuestionComment}
          editable={!busy}
          maxLength={2_000}
          multiline
          onChangeText={(comment) => update((current) => ({ ...current, comment }))}
          placeholder={MOBILE_COPY.workQuestionComment}
          placeholderTextColor={colors.textSecondary}
          style={[styles.input, { color: colors.textPrimary, borderColor: colors.hairlineStrong }]}
          value={draft.comment}
        />
      )}
      {paged ? (
        <View
          accessibilityLabel={MOBILE_COPY.questionSteps}
          accessibilityRole="tablist"
          style={styles.steps}
        >
          {questions.map((question, index) => {
            const done = answered(draft, question);
            const current = index === step;
            return (
              <Pressable
                accessibilityLabel={MOBILE_COPY.questionStepLabel(
                  index + 1,
                  questions.length,
                  question.header ?? question.prompt,
                  done,
                )}
                accessibilityRole="tab"
                accessibilityState={{ selected: current }}
                aria-selected={current}
                hitSlop={{ top: 12, bottom: 12 }}
                key={question.id}
                onPress={() => goTo(index)}
                style={styles.step}
              >
                <View
                  style={[
                    styles.dot,
                    current ? styles.dotCurrent : null,
                    done
                      ? { backgroundColor: colors.textSecondary }
                      : { borderWidth: 1, borderColor: colors.hairlineStrong },
                  ]}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {props.watchingOnly ? null : (
        <>
          <View style={styles.actions}>
            {paged && step > 0 ? (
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
                accessibilityState={{ disabled: busy || answer === undefined, busy }}
                disabled={busy || answer === undefined}
                onPress={() => {
                  if (answer === undefined) return;
                  void act(() => props.onSend(answer), reset);
                }}
                style={[
                  styles.primary,
                  {
                    backgroundColor: colors.send,
                    opacity: busy || answer === undefined ? 0.5 : 1,
                  },
                ]}
                testID="mobile-questionnaire-submit"
              >
                <Text style={[mobileTypography.rowLabel, { color: colors.sendLabel }]}>
                  {busy ? MOBILE_COPY.workQuestionSending : sendLabel}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityLabel={MOBILE_COPY.questionNext}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => goTo(step + 1)}
                style={[styles.primary, { backgroundColor: colors.send }]}
                testID="mobile-questionnaire-next"
              >
                <Text style={[mobileTypography.rowLabel, { color: colors.sendLabel }]}>
                  {MOBILE_COPY.questionNext}
                </Text>
              </Pressable>
            )}
          </View>
          {props.onDismiss === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={8}
              onPress={() => {
                const dismiss = props.onDismiss;
                if (dismiss !== undefined) void act(dismiss, reset);
              }}
              style={styles.quiet}
              testID="mobile-questionnaire-dismiss"
            >
              <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
                {MOBILE_COPY.workQuestionDismiss}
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
    </View>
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
  card: {
    marginHorizontal: mobileSpacing.md,
    marginBottom: mobileSpacing.sm,
    padding: mobileSpacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    gap: mobileSpacing.xs,
  },
  embedded: { marginHorizontal: 0, marginBottom: 0, padding: mobileSpacing.sm },
  layout: { paddingTop: mobileSpacing.xs },
  question: { gap: mobileSpacing.xs, paddingTop: mobileSpacing.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: mobileSpacing.xs },
  questionMeta: { flexDirection: "row", justifyContent: "space-between", gap: mobileSpacing.sm },
  header: { textTransform: "uppercase", letterSpacing: 0.4 },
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
  steps: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 4,
    paddingTop: mobileSpacing.sm,
  },
  step: { minWidth: 24, height: 20, alignItems: "center", justifyContent: "center" },
  dot: { width: 7, height: 7, borderRadius: radii.pill },
  dotCurrent: { width: 18 },
  actions: { flexDirection: "row", gap: mobileSpacing.sm, marginTop: mobileSpacing.sm },
  primary: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
  },
  secondary: {
    minHeight: 48,
    minWidth: 96,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.pill,
    paddingHorizontal: mobileSpacing.md,
  },
  quiet: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
