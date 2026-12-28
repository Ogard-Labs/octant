import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  loadMobileCanvasChoiceAnswers,
  reviseMobileCanvasChoiceAnswers,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCanvasBlockId,
  decodeCanvasId,
  type CanvasChoiceAnswer,
  type CanvasChoiceAnswerChange,
  type CanvasChoiceBlock,
  type QuestionnaireResponse,
} from "@octant/contracts";
import {
  canvasChoiceFormState,
  canvasChoiceQuestionFingerprint,
  isCompactInlineChoice,
  questionAnswerIsAllowed,
  validateCanvasChoiceAnswer,
} from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { Text, TextInput } from "../ui/Text";
import { applyAcceptedChoiceChanges } from "./canvasChoiceState";
import { t, tShared } from "../language/translate";

export type InlineChoiceSendResult =
  | { readonly status: "sent" }
  | { readonly status: "refused"; readonly message: string };

type ChoiceQuestion = CanvasChoiceBlock["questions"][number];

interface QuestionDraft {
  readonly selected: ReadonlyArray<string>;
  readonly custom: boolean;
  readonly customText: string;
  readonly note: string;
  /** The question digest when this draft was made; stale drafts are never submitted. */
  readonly fingerprint: string;
}

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function draftFromAnswer(
  question: ChoiceQuestion,
  block: CanvasChoiceBlock,
  answer: CanvasChoiceAnswer | undefined,
): QuestionDraft {
  return {
    selected: answer?.selectedOptionIds ?? [],
    custom: answer?.customAnswer !== undefined,
    customText: answer?.customAnswer ?? "",
    note: answer?.note ?? "",
    fingerprint: canvasChoiceQuestionFingerprint(question, block),
  };
}

function formatAnswerSummary(question: ChoiceQuestion, answer: CanvasChoiceAnswer): string {
  const base =
    answer.customAnswer !== undefined
      ? answer.customAnswer
      : (
          answer.selectedLabels ??
          question.options
            .filter((option) => answer.selectedOptionIds.includes(option.id))
            .map((option) => option.label)
        ).join(", ") || answer.selectedOptionIds.join(", ");
  return answer.note === undefined ? base : `${base} — ${answer.note}`;
}

/**
 * Interactive renderer for a `CanvasChoiceBlock`.
 *
 * - When `inline` is true, renders compact inline choices inside the owning
 *   thread (`docs/design/canvas.md#choice-block`): selecting options only edits
 *   local draft state, and pressing **Send** enqueues a message on the owning
 *   thread via `onSendInlineChoice` without ever writing to
 *   `canvas-choice-answers`.
 * - Otherwise renders the saved Decision Form for `CanvasDetailView`, keeping
 *   per-question selections, custom answers, notes, and fingerprints separate,
 *   preserving stale answers as read-only "Earlier answer" records, and
 *   handling sequence advancement and stale-version retries monotonically.
 */
export function InlineChoiceQuickReply(props: {
  readonly transport: MobileRemoteTransport;
  readonly canvasId: string;
  readonly block: CanvasChoiceBlock;
  readonly existingAnswers?: ReadonlyArray<CanvasChoiceAnswer> | undefined;
  readonly expectedSequence: number;
  readonly canMutate: boolean;
  readonly inline?: boolean;
  readonly threadLabel?: string | undefined;
  readonly readOnlyReason?: string | undefined;
  readonly onSendInlineChoice?:
    | ((
        block: CanvasChoiceBlock,
        response: QuestionnaireResponse,
      ) => Promise<InlineChoiceSendResult>)
    | undefined;
  readonly onAnswersSaved?: (answers: ReadonlyArray<CanvasChoiceAnswer>, sequence: number) => void;
}) {
  if (props.inline === true) {
    return (
      <InlineThreadChoiceCard
        block={props.block}
        canMutate={props.canMutate}
        onSend={props.onSendInlineChoice}
        readOnlyReason={props.readOnlyReason}
        threadLabel={props.threadLabel ?? t("the thread")}
      />
    );
  }
  return (
    <SavedDecisionFormCard
      block={props.block}
      canMutate={props.canMutate}
      canvasId={props.canvasId}
      existingAnswers={props.existingAnswers}
      expectedSequence={props.expectedSequence}
      onAnswersSaved={props.onAnswersSaved}
      transport={props.transport}
    />
  );
}

/**
 * Inline thread choice block (`presentation === "inline"`): supports 1–4
 * compact questions, single or multiple selection, optional `Other…` custom
 * answers, and an explicit Send button that enqueues the person's message on
 * the owning thread. Never writes `canvas-choice-answers`.
 */
function InlineThreadChoiceCard(props: {
  readonly block: CanvasChoiceBlock;
  readonly canMutate: boolean;
  readonly threadLabel: string;
  readonly readOnlyReason: string | undefined;
  readonly onSend:
    | ((
        block: CanvasChoiceBlock,
        response: QuestionnaireResponse,
      ) => Promise<InlineChoiceSendResult>)
    | undefined;
}) {
  const { colors } = useTheme();
  const { block, canMutate, onSend, threadLabel } = props;
  const compact = isCompactInlineChoice(block);
  const canSendNow = compact && canMutate && onSend !== undefined;
  const isQuickReplyBar =
    compact &&
    block.sections === undefined &&
    block.questions.length === 1 &&
    block.questions[0] !== undefined &&
    block.questions[0].options.every((option) => option.description === undefined);

  const [drafts, setDrafts] = useState<Readonly<Record<string, QuestionDraft>>>({});
  const [busy, setBusy] = useState(false);
  const [sentSummary, setSentSummary] = useState<string>();
  const [refusedMessage, setRefusedMessage] = useState<string>();

  const draftFor = (question: ChoiceQuestion): QuestionDraft => {
    const stored = own(drafts, question.id);
    if (
      stored !== undefined &&
      stored.fingerprint === canvasChoiceQuestionFingerprint(question, block)
    ) {
      return stored;
    }
    return draftFromAnswer(question, block, undefined);
  };

  const updateDraft = (
    question: ChoiceQuestion,
    updater: (current: QuestionDraft) => QuestionDraft,
  ) => {
    if (!canSendNow || busy || sentSummary !== undefined) return;
    setRefusedMessage(undefined);
    setDrafts((current) => {
      const existing = own(current, question.id);
      const base =
        existing !== undefined &&
        existing.fingerprint === canvasChoiceQuestionFingerprint(question, block)
          ? existing
          : draftFromAnswer(question, block, undefined);
      return {
        ...current,
        [question.id]: {
          ...updater(base),
          fingerprint: canvasChoiceQuestionFingerprint(question, block),
        },
      };
    });
  };

  const toggleOption = (question: ChoiceQuestion, optionId: string) => {
    const minSelections = question.minSelections ?? 1;
    const maxSelections =
      question.selection === "single" ? 1 : (question.maxSelections ?? question.options.length);
    updateDraft(question, (current) => {
      const exists = !current.custom && current.selected.includes(optionId);
      let nextSelected: ReadonlyArray<string>;
      if (question.selection === "single") {
        nextSelected = exists ? (minSelections === 0 ? [] : current.selected) : [optionId];
      } else if (exists) {
        nextSelected = current.selected.filter((id) => id !== optionId);
      } else if (current.selected.length >= maxSelections) {
        nextSelected = current.selected;
      } else {
        nextSelected = [...current.selected, optionId];
      }
      return { ...current, custom: false, customText: "", selected: nextSelected };
    });
  };

  const toggleCustom = (question: ChoiceQuestion) => {
    updateDraft(question, (current) => {
      const nextCustom = !current.custom;
      return {
        ...current,
        custom: nextCustom,
        selected: nextCustom ? [] : current.selected,
        customText: nextCustom ? current.customText : "",
      };
    });
  };

  const buildResponse = (): QuestionnaireResponse => ({
    version: 1,
    answers: block.questions.map((question) => {
      const draft = draftFor(question);
      const trimmedCustom = draft.customText.trim();
      return draft.custom
        ? { questionId: question.id, selectedOptionIds: [], customAnswer: trimmedCustom }
        : { questionId: question.id, selectedOptionIds: [...draft.selected] };
    }),
  });

  const questionnaire = { allowComment: false, questions: block.questions };
  const validation = canSendNow
    ? validateCanvasChoiceAnswer(questionnaire, JSON.stringify(buildResponse()))
    : undefined;
  const sendEnabled =
    canSendNow && !busy && sentSummary === undefined && validation?.status === "valid";

  const handleSend = async () => {
    if (!canSendNow || onSend === undefined || busy || sentSummary !== undefined) return;
    const validated = validateCanvasChoiceAnswer(questionnaire, JSON.stringify(buildResponse()));
    if (validated.status === "invalid") {
      setRefusedMessage(validated.message);
      return;
    }
    setBusy(true);
    setRefusedMessage(undefined);
    try {
      const result = await onSend(block, validated.response);
      if (result.status === "sent") {
        const summary = block.questions
          .map((question) => {
            const answer = validated.response.answers.find(
              (entry) => entry.questionId === question.id,
            );
            if (answer?.customAnswer !== undefined) return answer.customAnswer;
            return question.options
              .filter((option) => answer?.selectedOptionIds.includes(option.id) === true)
              .map((option) => option.label)
              .join(", ");
          })
          .filter((part) => part.length > 0)
          .join(" · ");
        setSentSummary(summary || t("Sent"));
      } else {
        setRefusedMessage(result.message);
      }
    } catch {
      setRefusedMessage(t("Could not send your answer. Try again."));
    } finally {
      setBusy(false);
    }
  };

  if (!canSendNow) {
    const reason =
      props.readOnlyReason ??
      (!compact
        ? t("Open this artifact to answer.")
        : t("Open this artifact beside its thread to answer."));
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.hairlineStrong },
        ]}
        testID={`mobile-inline-choice-${String(block.blockId)}`}
      >
        <Text style={[styles.cardTitle, { color: colors.textStrong }]}>{block.prompt}</Text>
        {block.questions.map((question) => (
          <View key={question.id} style={styles.questionGroup}>
            <Text style={[styles.questionPrompt, { color: colors.textPrimary }]}>
              {question.prompt}
            </Text>
            <View style={styles.chipRow}>
              {question.options.map((option) => (
                <View
                  key={option.id}
                  style={[
                    styles.chip,
                    {
                      borderColor: colors.hairlineStrong,
                      backgroundColor: colors.surfaceElevatedSolid,
                      opacity: 0.7,
                    },
                  ]}
                >
                  <Text style={[styles.chipLabel, { color: colors.textSecondary }]}>
                    {option.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ))}
        <Text style={[styles.note, { color: colors.textSecondary }]}>{tShared(reason)}</Text>
      </View>
    );
  }

  return (
    <View
      style={
        isQuickReplyBar
          ? styles.compactWrap
          : [styles.card, { backgroundColor: colors.surface, borderColor: colors.hairlineStrong }]
      }
      testID={`mobile-inline-choice-${String(block.blockId)}`}
    >
      <Text
        style={[
          isQuickReplyBar ? styles.prompt : styles.cardTitle,
          { color: isQuickReplyBar ? colors.textSecondary : colors.textStrong },
        ]}
      >
        {block.prompt}
      </Text>
      {block.questions.map((question) => {
        const draft = draftFor(question);
        const multi = question.selection === "multiple";
        const allowCustom = question.allowCustom !== false;
        const showQuestionPrompt =
          !isQuickReplyBar ||
          question.prompt.trim().toLowerCase() !== block.prompt.trim().toLowerCase();
        return (
          <View key={question.id} style={styles.questionGroup}>
            {showQuestionPrompt ? (
              <Text style={[styles.questionPrompt, { color: colors.textPrimary }]}>
                {question.prompt}
              </Text>
            ) : null}
            <View style={styles.chipRow}>
              {question.options.map((option) => {
                const active = !draft.custom && draft.selected.includes(option.id);
                return (
                  <Pressable
                    accessibilityRole={multi ? "checkbox" : "radio"}
                    accessibilityState={{
                      checked: active,
                      selected: active,
                      disabled: busy || sentSummary !== undefined,
                    }}
                    disabled={busy || sentSummary !== undefined}
                    key={option.id}
                    onPress={() => toggleOption(question, option.id)}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? colors.accent : colors.hairlineStrong,
                        backgroundColor: active ? colors.selection : colors.surfaceElevatedSolid,
                        opacity: busy || sentSummary !== undefined ? 0.6 : 1,
                      },
                    ]}
                    testID={`mobile-inline-choice-option-${String(block.blockId)}-${question.id}-${option.id}`}
                  >
                    <Text
                      style={[
                        styles.chipLabel,
                        { color: active ? colors.accent : colors.textPrimary },
                      ]}
                    >
                      {option.label}
                    </Text>
                    {option.description === undefined ? null : (
                      <Text style={[styles.optionDesc, { color: colors.textSecondary }]}>
                        {option.description}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
              {allowCustom ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    selected: draft.custom,
                    disabled: busy || sentSummary !== undefined,
                  }}
                  disabled={busy || sentSummary !== undefined}
                  onPress={() => toggleCustom(question)}
                  style={[
                    styles.chip,
                    {
                      borderColor: draft.custom ? colors.accent : colors.hairlineStrong,
                      backgroundColor: draft.custom
                        ? colors.selection
                        : colors.surfaceElevatedSolid,
                      opacity: busy || sentSummary !== undefined ? 0.6 : 1,
                    },
                  ]}
                  testID={`mobile-inline-choice-other-${String(block.blockId)}-${question.id}`}
                >
                  <Text
                    style={[
                      styles.chipLabel,
                      { color: draft.custom ? colors.accent : colors.textPrimary },
                    ]}
                  >
                    {t("Other…")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {draft.custom && sentSummary === undefined ? (
              <TextInput
                accessibilityLabel={t`Written answer for ${question.prompt}`}
                editable={!busy}
                onChangeText={(text) =>
                  updateDraft(question, (current) => ({ ...current, customText: text }))
                }
                placeholder={t("Write another option…")}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    borderColor: colors.hairlineStrong,
                    backgroundColor: colors.instrumentWell,
                  },
                ]}
                testID={`mobile-inline-choice-custom-${String(block.blockId)}-${question.id}`}
                value={draft.customText}
              />
            ) : null}
          </View>
        );
      })}
      <Pressable
        accessibilityLabel={t`Send to ${threadLabel}`}
        accessibilityRole="button"
        disabled={!sendEnabled}
        onPress={() => void handleSend()}
        style={[
          styles.submitButton,
          { backgroundColor: colors.proceedFill, opacity: sendEnabled ? 1 : 0.45 },
        ]}
        testID={`mobile-inline-choice-send-${String(block.blockId)}`}
      >
        <Text style={[styles.submitLabel, { color: colors.proceedLabel }]}>
          {busy
            ? t("Sending…")
            : sentSummary !== undefined
              ? t("Sent")
              : isQuickReplyBar
                ? t("Send")
                : t`Send to ${threadLabel}`}
        </Text>
      </Pressable>
      {sentSummary === undefined ? null : (
        <Text
          style={[styles.note, { color: colors.textSecondary }]}
          testID={`mobile-inline-choice-sent-${String(block.blockId)}`}
        >
          {t`Sent to ${threadLabel}: ${sentSummary}`}
        </Text>
      )}
      {refusedMessage === undefined ? null : (
        <Text
          style={[styles.note, { color: colors.danger }]}
          testID={`mobile-inline-choice-error-${String(block.blockId)}`}
        >
          {tShared(refusedMessage)}
        </Text>
      )}
    </View>
  );
}

/**
 * Saved Decision Form rendered inside `CanvasDetailView`:
 * - Uses `canvasChoiceFormState` so answers saved under an older question
 *   fingerprint are displayed read-only as "Earlier answer" and never silently
 *   resubmitted under the revised question.
 * - Maintains independent per-question drafts (selection, custom answer, note)
 *   so editing one question never overwrites another question's answer or note.
 * - Tracks the Canvas answer sequence monotonically, retains accepted sequence
 *   and changes immediately even if the follow-up read fails, and retries once
 *   after reloading on a `stale-version` refusal.
 */
function SavedDecisionFormCard(props: {
  readonly transport: MobileRemoteTransport;
  readonly canvasId: string;
  readonly block: CanvasChoiceBlock;
  readonly existingAnswers: ReadonlyArray<CanvasChoiceAnswer> | undefined;
  readonly expectedSequence: number;
  readonly canMutate: boolean;
  readonly onAnswersSaved:
    | ((answers: ReadonlyArray<CanvasChoiceAnswer>, sequence: number) => void)
    | undefined;
}) {
  const { colors } = useTheme();
  const { block, canMutate, canvasId, existingAnswers, expectedSequence, transport } = props;
  const form = canvasChoiceFormState(block, existingAnswers ?? []);
  const blockScope = `${canvasId}:${String(block.blockId)}`;

  const [drafts, setDrafts] = useState<Readonly<Record<string, QuestionDraft>>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();

  const mountedRef = useRef(true);
  const scopeRef = useRef(blockScope);
  const sequenceRef = useRef(expectedSequence);
  const answersRef = useRef<ReadonlyArray<CanvasChoiceAnswer>>(existingAnswers ?? []);
  const onAnswersSavedRef = useRef(props.onAnswersSaved);
  onAnswersSavedRef.current = props.onAnswersSaved;
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (scopeRef.current !== blockScope) {
      scopeRef.current = blockScope;
      sequenceRef.current = expectedSequence;
      answersRef.current = existingAnswers ?? [];
      setDrafts({});
      setNotice(undefined);
      return;
    }
    if (expectedSequence > sequenceRef.current) {
      sequenceRef.current = expectedSequence;
      answersRef.current = existingAnswers ?? [];
    } else if (expectedSequence === sequenceRef.current && existingAnswers !== undefined) {
      answersRef.current = existingAnswers;
    }
  }, [blockScope, existingAnswers, expectedSequence]);

  const savedEntryFor = (questionId: string) =>
    form.questions.find((entry) => entry.question.id === questionId);

  const liveDraftFor = (question: ChoiceQuestion): QuestionDraft | undefined => {
    const stored = own(drafts, question.id);
    return stored !== undefined &&
      stored.fingerprint === canvasChoiceQuestionFingerprint(question, block)
      ? stored
      : undefined;
  };

  const displayDraftFor = (question: ChoiceQuestion): QuestionDraft =>
    liveDraftFor(question) ?? draftFromAnswer(question, block, savedEntryFor(question.id)?.answer);

  const editQuestion = (
    question: ChoiceQuestion,
    updater: (current: QuestionDraft) => QuestionDraft,
  ) => {
    if (!canMutate) return;
    setNotice(undefined);
    setDrafts((current) => {
      const existing = own(current, question.id);
      const fingerprint = canvasChoiceQuestionFingerprint(question, block);
      const base =
        existing !== undefined && existing.fingerprint === fingerprint
          ? existing
          : draftFromAnswer(question, block, savedEntryFor(question.id)?.answer);
      return {
        ...current,
        [question.id]: { ...updater(base), fingerprint },
      };
    });
  };

  const dirtyQuestions = block.questions.filter((question) => liveDraftFor(question) !== undefined);

  const submitDrafts = () => {
    const submitted = new Map<string, QuestionDraft>();
    const blockId = decodeCanvasBlockId(String(block.blockId));
    const changes: CanvasChoiceAnswerChange[] = [];

    for (const question of block.questions) {
      const draft = liveDraftFor(question);
      if (draft === undefined) continue;
      submitted.set(question.id, draft);
      const saved = savedEntryFor(question.id)?.answer;
      const trimmedCustom = draft.customText.trim();
      const trimmedNote = question.allowNote === false ? "" : draft.note.trim();

      if (draft.custom) {
        if (trimmedCustom.length === 0) {
          setNotice(t`Write an answer for "${question.prompt}".`);
          return;
        }
        changes.push({
          kind: "set",
          blockId,
          questionId: question.id,
          questionFingerprint: draft.fingerprint,
          selectedOptionIds: [],
          customAnswer: trimmedCustom,
          ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
        });
      } else if (draft.selected.length === 0) {
        if (saved !== undefined) {
          changes.push({
            kind: "clear",
            blockId,
            questionId: question.id,
            questionFingerprint: draft.fingerprint,
          });
        }
      } else {
        if (!questionAnswerIsAllowed(question, { selectedOptionIds: draft.selected })) {
          setNotice(t`Select a valid option for "${question.prompt}".`);
          return;
        }
        changes.push({
          kind: "set",
          blockId,
          questionId: question.id,
          questionFingerprint: draft.fingerprint,
          selectedOptionIds: [...draft.selected],
          ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
        });
      }
    }

    if (changes.length === 0) {
      setNotice(t("Choose an option before saving."));
      return;
    }

    const runSave = async () => {
      if (!mountedRef.current) return;
      setBusy(true);
      setNotice(undefined);
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const result = await reviseMobileCanvasChoiceAnswers(transport, {
            kind: "canvas-choice-answers-revise",
            canvasId: decodeCanvasId(canvasId),
            expectedSequence: sequenceRef.current,
            changes,
          });
          if (!mountedRef.current || scopeRef.current !== blockScope) return;
          if (result.kind === "accepted") {
            const optimisticAnswers = applyAcceptedChoiceChanges(
              answersRef.current,
              block,
              changes,
              new Date().toISOString(),
            );
            if (result.sequence >= sequenceRef.current) {
              sequenceRef.current = result.sequence;
              answersRef.current = optimisticAnswers;
              onAnswersSavedRef.current?.(optimisticAnswers, result.sequence);
            }
            setDrafts((current) => {
              const remaining: Record<string, QuestionDraft> = {};
              for (const [key, value] of Object.entries(current)) {
                if (submitted.get(key) !== value) remaining[key] = value;
              }
              return remaining;
            });
            setNotice(t("Saved."));
            const refreshed = await loadMobileCanvasChoiceAnswers(transport, canvasId).catch(
              () => undefined,
            );
            if (
              mountedRef.current &&
              scopeRef.current === blockScope &&
              refreshed?.kind === "ready" &&
              refreshed.sequence >= sequenceRef.current
            ) {
              sequenceRef.current = refreshed.sequence;
              answersRef.current = refreshed.answers;
              onAnswersSavedRef.current?.(refreshed.answers, refreshed.sequence);
            }
            return;
          }
          if (result.denialCode === "stale-version" && attempt === 0) {
            const refreshed = await loadMobileCanvasChoiceAnswers(transport, canvasId).catch(
              () => undefined,
            );
            if (!mountedRef.current || scopeRef.current !== blockScope) return;
            if (refreshed?.kind === "ready") {
              if (refreshed.sequence >= sequenceRef.current) {
                sequenceRef.current = refreshed.sequence;
                answersRef.current = refreshed.answers;
                onAnswersSavedRef.current?.(refreshed.answers, refreshed.sequence);
              }
              continue;
            }
          }
          setNotice(result.message);
          return;
        }
        setNotice(t("The answers changed on this computer; try again."));
      } catch {
        if (mountedRef.current) setNotice(t("Could not save that choice."));
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    };

    const next = writeQueueRef.current.then(runSave, runSave);
    writeQueueRef.current = next;
  };

  return (
    <View
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.hairlineStrong }]}
      testID={`mobile-canvas-choice-${String(block.blockId)}`}
    >
      <Text style={[styles.cardTitle, { color: colors.textStrong }]}>{block.prompt}</Text>
      {form.questions.map(({ question, stale }) => {
        const draft = displayDraftFor(question);
        const multi = question.selection === "multiple";
        const allowCustom = question.allowCustom !== false;
        const allowNote = question.allowNote !== false;
        const minSelections = question.minSelections ?? 1;
        const maxSelections = multi ? (question.maxSelections ?? question.options.length) : 1;
        return (
          <View key={question.id} style={styles.questionGroup}>
            <Text style={[styles.questionPrompt, { color: colors.textPrimary }]}>
              {question.prompt}
            </Text>
            {stale === undefined ? null : (
              <Text
                style={[styles.earlierAnswer, { color: colors.textSecondary }]}
                testID={`mobile-canvas-choice-stale-${question.id}`}
              >
                {t`Earlier answer: ${formatAnswerSummary(question, stale)}`}
              </Text>
            )}
            <View style={styles.chipRow}>
              {question.options.map((option) => {
                const active = !draft.custom && draft.selected.includes(option.id);
                return (
                  <Pressable
                    accessibilityRole={multi ? "checkbox" : "radio"}
                    accessibilityState={{ checked: active, disabled: !canMutate || busy }}
                    disabled={!canMutate || busy}
                    key={option.id}
                    onPress={() => {
                      editQuestion(question, (current) => {
                        const exists = !current.custom && current.selected.includes(option.id);
                        let nextSelected: ReadonlyArray<string>;
                        if (multi) {
                          nextSelected = exists
                            ? current.selected.filter((id) => id !== option.id)
                            : current.selected.length >= maxSelections
                              ? current.selected
                              : [...current.selected, option.id];
                        } else {
                          nextSelected = exists
                            ? minSelections === 0
                              ? []
                              : current.selected
                            : [option.id];
                        }
                        return {
                          ...current,
                          custom: false,
                          customText: "",
                          selected: nextSelected,
                        };
                      });
                    }}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? colors.accent : colors.hairlineStrong,
                        backgroundColor: active ? colors.selection : colors.control,
                      },
                    ]}
                    testID={`mobile-canvas-choice-opt-${question.id}-${option.id}`}
                  >
                    <Text
                      style={[
                        styles.chipLabel,
                        { color: active ? colors.accent : colors.textPrimary },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
              {canMutate && allowCustom ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: draft.custom, disabled: busy }}
                  disabled={busy}
                  onPress={() => {
                    editQuestion(question, (current) => ({
                      ...current,
                      custom: !current.custom,
                      selected: !current.custom ? [] : current.selected,
                      customText: !current.custom ? current.customText : "",
                    }));
                  }}
                  style={[
                    styles.chip,
                    {
                      borderColor: draft.custom ? colors.accent : colors.hairlineStrong,
                      backgroundColor: draft.custom ? colors.selection : colors.control,
                    },
                  ]}
                  testID={`mobile-canvas-choice-other-${question.id}`}
                >
                  <Text
                    style={[
                      styles.chipLabel,
                      { color: draft.custom ? colors.accent : colors.textPrimary },
                    ]}
                  >
                    {t("Other…")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {canMutate && draft.custom ? (
              <TextInput
                accessibilityLabel={t`Written answer for ${question.prompt}`}
                editable={!busy}
                onChangeText={(text) =>
                  editQuestion(question, (current) => ({ ...current, customText: text }))
                }
                placeholder={t("Write another option…")}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    borderColor: colors.hairlineStrong,
                    backgroundColor: colors.instrumentWell,
                  },
                ]}
                testID={`mobile-canvas-choice-custom-${question.id}`}
                value={draft.customText}
              />
            ) : !canMutate && draft.custom && draft.customText.length > 0 ? (
              <Text
                style={[styles.note, { color: colors.textPrimary }]}
                testID={`mobile-canvas-choice-custom-readonly-${question.id}`}
              >
                {t`Written answer: ${draft.customText}`}
              </Text>
            ) : null}
            {canMutate && allowNote ? (
              <TextInput
                accessibilityLabel={t`Note for ${question.prompt}`}
                editable={!busy}
                onChangeText={(text) =>
                  editQuestion(question, (current) => ({ ...current, note: text }))
                }
                placeholder={t("Optional note")}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    borderColor: colors.hairlineStrong,
                    backgroundColor: colors.instrumentWell,
                  },
                ]}
                testID={`mobile-canvas-choice-note-${question.id}`}
                value={tShared(draft.note)}
              />
            ) : !canMutate && draft.note.length > 0 ? (
              <Text
                style={[styles.note, { color: colors.textSecondary }]}
              >{t`Note: ${tShared(draft.note)}`}</Text>
            ) : null}
          </View>
        );
      })}
      {canMutate ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy || dirtyQuestions.length === 0}
          onPress={submitDrafts}
          style={[
            styles.submitButton,
            {
              backgroundColor: colors.proceedFill,
              opacity: busy || dirtyQuestions.length === 0 ? 0.5 : 1,
            },
          ]}
          testID={`mobile-canvas-choice-submit-${String(block.blockId)}`}
        >
          <Text style={[styles.submitLabel, { color: colors.proceedLabel }]}>
            {busy ? t("Saving…") : t("Save choice")}
          </Text>
        </Pressable>
      ) : null}
      {notice === undefined ? null : (
        <Text
          style={[styles.note, { color: colors.textSecondary }]}
          testID={`mobile-canvas-choice-notice-${String(block.blockId)}`}
        >
          {tShared(notice)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  compactWrap: {
    gap: space.xs,
    paddingVertical: space.xs,
  },
  card: {
    marginHorizontal: space.md,
    padding: space.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    gap: space.sm,
  },
  cardTitle: {
    fontSize: typography.body.fontSize,
    fontWeight: "600",
  },
  prompt: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  questionGroup: {
    gap: space.xs,
  },
  questionPrompt: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  earlierAnswer: {
    fontSize: typography.caption.fontSize,
    fontStyle: "italic",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    justifyContent: "center",
  },
  chipLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  optionDesc: {
    fontSize: typography.micro.fontSize,
    marginTop: 2,
  },
  input: {
    minHeight: 38,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    fontSize: typography.body.fontSize,
  },
  submitButton: {
    minHeight: 38,
    paddingHorizontal: space.md,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  submitLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "600",
  },
  note: {
    fontSize: typography.caption.fontSize,
  },
});
