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
} from "@octant/contracts";
import {
  canvasChoiceQuestionFingerprint,
  isCompactInlineChoice,
  questionAnswerIsAllowed,
} from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { Text, TextInput } from "../ui/Text";

/**
 * Interactive renderer for a `CanvasChoiceBlock`. When `inline` is true and
 * `isCompactInlineChoice(block)` holds, renders compact single-tap quick-reply
 * chips directly in the transcript; otherwise renders the full question card
 * for `CanvasDetailView`.
 */
export function InlineChoiceQuickReply(props: {
  readonly transport: MobileRemoteTransport;
  readonly canvasId: string;
  readonly block: CanvasChoiceBlock;
  readonly existingAnswers?: ReadonlyArray<CanvasChoiceAnswer> | undefined;
  readonly expectedSequence: number;
  readonly canMutate: boolean;
  readonly inline?: boolean;
  readonly onAnswersSaved?: (answers: ReadonlyArray<CanvasChoiceAnswer>, sequence: number) => void;
}) {
  const { colors } = useTheme();
  const { block, canMutate, canvasId, existingAnswers, transport } = props;
  const compact = props.inline === true && isCompactInlineChoice(block);
  const initialSelections = (answers: ReadonlyArray<CanvasChoiceAnswer> | undefined) => {
    const initial: Record<string, ReadonlyArray<string>> = {};
    for (const entry of answers ?? []) {
      initial[entry.questionId] = entry.selectedOptionIds;
    }
    return initial;
  };
  const initialNote = (answers: ReadonlyArray<CanvasChoiceAnswer> | undefined) =>
    answers?.find((entry) => entry.note !== undefined)?.note ?? "";
  const [selections, setSelections] = useState<Readonly<Record<string, ReadonlyArray<string>>>>(
    () => initialSelections(existingAnswers),
  );
  const [note, setNote] = useState(() => initialNote(existingAnswers));
  const blockScope = `${canvasId}:${String(block.blockId)}`;
  const lastSyncedRef = useRef({ scope: blockScope, sequence: props.expectedSequence });
  useEffect(() => {
    const prev = lastSyncedRef.current;
    if (prev.scope === blockScope && props.expectedSequence <= prev.sequence) return;
    lastSyncedRef.current = { scope: blockScope, sequence: props.expectedSequence };
    setSelections(initialSelections(existingAnswers));
    setNote(initialNote(existingAnswers));
  }, [blockScope, existingAnswers, props.expectedSequence]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();

  const submitSelections = async (
    nextSelections: Readonly<Record<string, ReadonlyArray<string>>>,
    nextNote: string,
  ) => {
    const trimmedNote = nextNote.trim();
    const blockId = decodeCanvasBlockId(String(block.blockId));
    const changes: CanvasChoiceAnswerChange[] = [];
    for (const question of block.questions) {
      const selectedOptionIds = [...(nextSelections[question.id] ?? [])];
      if (selectedOptionIds.length === 0) continue;
      if (!questionAnswerIsAllowed(question, { selectedOptionIds })) {
        setNotice(`Select a valid option for "${question.prompt}".`);
        return;
      }
      changes.push({
        kind: "set",
        blockId,
        questionId: question.id,
        questionFingerprint: canvasChoiceQuestionFingerprint(question),
        selectedOptionIds,
        ...(trimmedNote.length > 0 && question.allowNote !== false ? { note: trimmedNote } : {}),
      });
    }
    if (changes.length === 0) {
      setNotice("Choose an option before saving.");
      return;
    }
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await reviseMobileCanvasChoiceAnswers(transport, {
        kind: "canvas-choice-answers-revise",
        canvasId: decodeCanvasId(canvasId),
        expectedSequence: props.expectedSequence,
        changes,
      });
      if (result.kind === "accepted") {
        const refreshed = await loadMobileCanvasChoiceAnswers(transport, canvasId).catch(
          () => undefined,
        );
        if (refreshed?.kind === "ready") {
          props.onAnswersSaved?.(refreshed.answers, refreshed.sequence);
        }
        setNotice("Saved.");
      } else {
        setNotice(result.message);
      }
    } catch {
      setNotice("Could not save that choice.");
    } finally {
      setBusy(false);
    }
  };

  if (compact) {
    const firstQuestion = block.questions[0];
    if (firstQuestion === undefined) return null;
    const picked = selections[firstQuestion.id] ?? [];
    return (
      <View style={styles.compactWrap} testID={`mobile-inline-choice-${String(block.blockId)}`}>
        <Text style={[styles.prompt, { color: colors.textSecondary }]}>{block.prompt}</Text>
        <View style={styles.chipRow}>
          {firstQuestion.options.map((option) => {
            const active = picked.includes(option.id);
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled: !canMutate || busy }}
                disabled={!canMutate || busy}
                key={option.id}
                onPress={() => {
                  const next = { ...selections, [firstQuestion.id]: [option.id] };
                  setSelections(next);
                  void submitSelections(next, note);
                }}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? colors.accent : colors.hairlineStrong,
                    backgroundColor: active ? colors.selection : colors.surfaceElevatedSolid,
                    opacity: !canMutate || busy ? 0.6 : 1,
                  },
                ]}
                testID={`mobile-inline-choice-option-${String(block.blockId)}-${option.id}`}
              >
                <Text
                  style={[styles.chipLabel, { color: active ? colors.accent : colors.textPrimary }]}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {notice === undefined ? null : (
          <Text style={[styles.note, { color: colors.textSecondary }]}>{notice}</Text>
        )}
      </View>
    );
  }

  return (
    <View
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.hairlineStrong }]}
      testID={`mobile-canvas-choice-${String(block.blockId)}`}
    >
      <Text style={[styles.cardTitle, { color: colors.textStrong }]}>{block.prompt}</Text>
      {block.questions.map((question) => {
        const picked = selections[question.id] ?? [];
        const multi = question.selection === "multiple";
        return (
          <View key={question.id} style={styles.questionGroup}>
            <Text style={[styles.questionPrompt, { color: colors.textPrimary }]}>
              {question.prompt}
            </Text>
            <View style={styles.chipRow}>
              {question.options.map((option) => {
                const active = picked.includes(option.id);
                return (
                  <Pressable
                    accessibilityRole={multi ? "checkbox" : "radio"}
                    accessibilityState={{ checked: active, disabled: !canMutate || busy }}
                    disabled={!canMutate || busy}
                    key={option.id}
                    onPress={() => {
                      const nextForQuestion = multi
                        ? active
                          ? picked.filter((id) => id !== option.id)
                          : [...picked, option.id]
                        : [option.id];
                      setSelections((current) => ({ ...current, [question.id]: nextForQuestion }));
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
            </View>
          </View>
        );
      })}
      {canMutate ? (
        <>
          <TextInput
            accessibilityLabel="Comment (optional)"
            editable={!busy}
            onChangeText={setNote}
            placeholder="Optional note"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                borderColor: colors.hairlineStrong,
                backgroundColor: colors.instrumentWell,
              },
            ]}
            value={note}
          />
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void submitSelections(selections, note)}
            style={[
              styles.submitButton,
              { backgroundColor: colors.proceedFill, opacity: busy ? 0.5 : 1 },
            ]}
            testID={`mobile-canvas-choice-submit-${String(block.blockId)}`}
          >
            <Text style={[styles.submitLabel, { color: colors.proceedLabel }]}>Save choice</Text>
          </Pressable>
        </>
      ) : null}
      {notice === undefined ? null : (
        <Text style={[styles.note, { color: colors.textSecondary }]}>{notice}</Text>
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
