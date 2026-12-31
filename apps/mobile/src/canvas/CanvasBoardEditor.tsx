import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type {
  CanvasPlanBlock,
  CanvasPlanPhaseId,
  CanvasPlanTask,
  CanvasPlanTaskId,
  CanvasPlanTaskStatus,
} from "@octant/contracts";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ToolButton } from "../ui/ToolButton";
import { Icon } from "../ui/Icon";
import { Text, TextInput } from "../ui/Text";
import {
  addBoardCard,
  addBoardColumn,
  BOARD_TASK_STATUSES,
  editBoardCard,
  moveBoardCard,
  moveBoardColumn,
  removeBoardCard,
  removeBoardColumn,
  renameBoardColumn,
  type BoardEditResult,
} from "./canvasBoardEdits";
import { t, tShared } from "../language/translate";

export interface CanvasBoardEditorProps {
  readonly block: CanvasPlanBlock;
  readonly editable: boolean;
  readonly busy: boolean;
  readonly onCommit: (next: CanvasPlanBlock) => Promise<boolean>;
}

const STATUS_LABEL: Readonly<Record<CanvasPlanTaskStatus, string>> = {
  todo: t("To do"),
  doing: t("Doing"),
  blocked: t("Blocked"),
  done: t("Done"),
};

/**
 * Phone-scale board view and editor for a Canvas `plan` block.
 *
 * Restricted, watching, unproved, and stale sessions see the board purely
 * read-only (`editable: false`). Host-person sessions may add, edit, move, and
 * remove columns (phases) and cards (tasks); every change is sent through
 * `canvas-document-revise` where the host re-checks authority and schema bounds.
 */
export function CanvasBoardEditor(props: CanvasBoardEditorProps) {
  const { block, editable, busy, onCommit } = props;
  const { colors } = useTheme();
  const [notice, setNotice] = useState<string>();
  const [newColumnTitle, setNewColumnTitle] = useState("");
  const [renamingPhaseId, setRenamingPhaseId] = useState<CanvasPlanPhaseId>();
  const [renameTitle, setRenameTitle] = useState("");
  const [draftCards, setDraftCards] = useState<Readonly<Record<string, string>>>({});
  const [draftNotes, setDraftNotes] = useState<Readonly<Record<string, string>>>({});
  const [editingTaskId, setEditingTaskId] = useState<CanvasPlanTaskId>();
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const apply = async (result: BoardEditResult, onApplied?: () => void) => {
    if (!result.ok) {
      setNotice(result.message);
      return;
    }
    setNotice(undefined);
    const accepted = await onCommit(result.block);
    if (accepted) onApplied?.();
  };

  const beginEditCard = (task: CanvasPlanTask) => {
    setEditingTaskId(task.taskId);
    setEditTitle(task.title);
    setEditNotes(task.notes ?? "");
    setNotice(undefined);
  };

  return (
    <View style={styles.root} testID={`mobile-canvas-board-${String(block.blockId)}`}>
      <Text style={[styles.boardTitle, { color: colors.textStrong }]}>{block.title}</Text>
      {notice === undefined ? null : (
        <Text style={[styles.notice, { color: colors.danger }]} testID="mobile-canvas-board-notice">
          {tShared(notice)}
        </Text>
      )}
      {block.phases.map((phase, phaseIndex) => {
        const phaseKey = String(phase.phaseId);
        const cards = block.tasks.filter((task) => String(task.phaseId) === phaseKey);
        const isRenaming = renamingPhaseId !== undefined && String(renamingPhaseId) === phaseKey;
        const prevPhase = block.phases[phaseIndex - 1];
        const nextPhase = block.phases[phaseIndex + 1];

        return (
          <View
            key={phaseKey}
            style={[
              styles.column,
              {
                backgroundColor: colors.surfaceElevatedSolid,
                borderColor: colors.edge,
              },
            ]}
            testID={`mobile-canvas-board-column-${phaseKey}`}
          >
            <View style={styles.columnHeader}>
              {editable && isRenaming ? (
                <View style={styles.inlineForm}>
                  <TextInput
                    onChangeText={setRenameTitle}
                    placeholder={MOBILE_COPY.canvasBoardAddColumnPlaceholder}
                    placeholderTextColor={colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        color: colors.textPrimary,
                        backgroundColor: colors.instrumentWell,
                        borderColor: colors.edge,
                      },
                    ]}
                    testID={`mobile-canvas-board-rename-column-input-${phaseKey}`}
                    value={renameTitle}
                  />
                  <View style={styles.actionRow}>
                    <ToolButton
                      disabled={busy}
                      label={MOBILE_COPY.canvasBoardSave}
                      onPress={() =>
                        void apply(renameBoardColumn(block, phase.phaseId, renameTitle), () => {
                          setRenamingPhaseId(undefined);
                          setRenameTitle("");
                        })
                      }
                      primary
                      testID={`mobile-canvas-board-rename-column-save-${phaseKey}`}
                    />
                    <ToolButton
                      disabled={busy}
                      label={MOBILE_COPY.canvasBoardCancel}
                      onPress={() => {
                        setRenamingPhaseId(undefined);
                        setRenameTitle("");
                      }}
                      testID={`mobile-canvas-board-rename-column-cancel-${phaseKey}`}
                    />
                  </View>
                </View>
              ) : (
                <>
                  <Text
                    style={[styles.columnTitle, { color: colors.textStrong }]}
                    testID={`mobile-canvas-board-column-title-${phaseKey}`}
                  >
                    {phase.title} ({cards.length})
                  </Text>
                  {editable ? (
                    <View style={styles.iconActions}>
                      {phaseIndex > 0 ? (
                        <SmallIconAction
                          disabled={busy}
                          icon="chevron-up"
                          label={t`Move column ${phase.title} earlier`}
                          onPress={() => void apply(moveBoardColumn(block, phase.phaseId, "left"))}
                          testID={`mobile-canvas-board-move-column-left-${phaseKey}`}
                        />
                      ) : null}
                      {phaseIndex < block.phases.length - 1 ? (
                        <SmallIconAction
                          disabled={busy}
                          icon="chevron-down"
                          label={t`Move column ${phase.title} later`}
                          onPress={() => void apply(moveBoardColumn(block, phase.phaseId, "right"))}
                          testID={`mobile-canvas-board-move-column-right-${phaseKey}`}
                        />
                      ) : null}
                      <SmallIconAction
                        disabled={busy}
                        icon="create-outline"
                        label={t`Rename column ${phase.title}`}
                        onPress={() => {
                          setRenamingPhaseId(phase.phaseId);
                          setRenameTitle(phase.title);
                        }}
                        testID={`mobile-canvas-board-rename-column-${phaseKey}`}
                      />
                      {block.phases.length > 1 ? (
                        <SmallIconAction
                          disabled={busy}
                          icon="close-circle-outline"
                          label={t`Remove column ${phase.title}`}
                          onPress={() => void apply(removeBoardColumn(block, phase.phaseId))}
                          testID={`mobile-canvas-board-remove-column-${phaseKey}`}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </>
              )}
            </View>

            {cards.length === 0 ? (
              <Text style={[styles.emptyCards, { color: colors.textTertiary }]}>
                {t("No cards")}
              </Text>
            ) : (
              cards.map((task, cardIndex) => {
                const taskKey = String(task.taskId);
                const isEditing = editingTaskId !== undefined && String(editingTaskId) === taskKey;
                return (
                  <View
                    key={taskKey}
                    style={[
                      styles.card,
                      {
                        backgroundColor: colors.control,
                        borderColor: colors.edge,
                      },
                    ]}
                    testID={`mobile-canvas-board-card-${taskKey}`}
                  >
                    {editable && isEditing ? (
                      <View style={styles.inlineForm}>
                        <TextInput
                          onChangeText={setEditTitle}
                          placeholder={MOBILE_COPY.canvasBoardAddCardPlaceholder}
                          placeholderTextColor={colors.textTertiary}
                          style={[
                            styles.input,
                            {
                              color: colors.textPrimary,
                              backgroundColor: colors.instrumentWell,
                              borderColor: colors.edge,
                            },
                          ]}
                          testID={`mobile-canvas-board-edit-card-title-${taskKey}`}
                          value={editTitle}
                        />
                        <TextInput
                          onChangeText={setEditNotes}
                          placeholder={MOBILE_COPY.canvasBoardCardNotesPlaceholder}
                          placeholderTextColor={colors.textTertiary}
                          style={[
                            styles.input,
                            {
                              color: colors.textPrimary,
                              backgroundColor: colors.instrumentWell,
                              borderColor: colors.edge,
                            },
                          ]}
                          testID={`mobile-canvas-board-edit-card-notes-${taskKey}`}
                          value={editNotes}
                        />
                        <View style={styles.actionRow}>
                          <ToolButton
                            disabled={busy}
                            label={MOBILE_COPY.canvasBoardSave}
                            onPress={() =>
                              void apply(
                                editBoardCard(block, task.taskId, {
                                  title: editTitle,
                                  notes: editNotes,
                                }),
                                () => setEditingTaskId(undefined),
                              )
                            }
                            primary
                            testID={`mobile-canvas-board-edit-card-save-${taskKey}`}
                          />
                          <ToolButton
                            disabled={busy}
                            label={MOBILE_COPY.canvasBoardCancel}
                            onPress={() => setEditingTaskId(undefined)}
                            testID={`mobile-canvas-board-edit-card-cancel-${taskKey}`}
                          />
                        </View>
                      </View>
                    ) : (
                      <>
                        <View style={styles.cardTop}>
                          <View style={styles.cardBody}>
                            <Text
                              style={[styles.cardTitle, { color: colors.textPrimary }]}
                              testID={`mobile-canvas-board-card-title-${taskKey}`}
                            >
                              {task.title}
                            </Text>
                            {task.notes === undefined ? null : (
                              <Text style={[styles.cardNotes, { color: colors.textSecondary }]}>
                                {task.notes}
                              </Text>
                            )}
                            <Text
                              style={[styles.cardMeta, { color: colors.textTertiary }]}
                              testID={`mobile-canvas-board-card-status-label-${taskKey}`}
                            >
                              {STATUS_LABEL[task.status]}
                            </Text>
                          </View>
                          {editable ? (
                            <View style={styles.iconActions}>
                              {cardIndex > 0 ? (
                                <SmallIconAction
                                  disabled={busy}
                                  icon="chevron-up"
                                  label={t`Move ${task.title} up`}
                                  onPress={() =>
                                    void apply(
                                      moveBoardCard(block, task.taskId, { direction: "up" }),
                                    )
                                  }
                                  testID={`mobile-canvas-board-move-card-up-${taskKey}`}
                                />
                              ) : null}
                              {cardIndex < cards.length - 1 ? (
                                <SmallIconAction
                                  disabled={busy}
                                  icon="chevron-down"
                                  label={t`Move ${task.title} down`}
                                  onPress={() =>
                                    void apply(
                                      moveBoardCard(block, task.taskId, { direction: "down" }),
                                    )
                                  }
                                  testID={`mobile-canvas-board-move-card-down-${taskKey}`}
                                />
                              ) : null}
                              <SmallIconAction
                                disabled={busy}
                                icon="create-outline"
                                label={t`Edit ${task.title}`}
                                onPress={() => beginEditCard(task)}
                                testID={`mobile-canvas-board-edit-card-${taskKey}`}
                              />
                              <SmallIconAction
                                disabled={busy}
                                icon="close-circle-outline"
                                label={t`Remove ${task.title}`}
                                onPress={() => void apply(removeBoardCard(block, task.taskId))}
                                testID={`mobile-canvas-board-remove-card-${taskKey}`}
                              />
                            </View>
                          ) : null}
                        </View>
                        {editable ? (
                          <View style={styles.cardControls}>
                            <View style={styles.pillRow}>
                              {BOARD_TASK_STATUSES.map((statusOption) => {
                                const selected = task.status === statusOption.id;
                                return (
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ selected, disabled: busy }}
                                    disabled={busy}
                                    key={statusOption.id}
                                    onPress={() =>
                                      void apply(
                                        moveBoardCard(block, task.taskId, {
                                          status: statusOption.id,
                                        }),
                                      )
                                    }
                                    style={[
                                      styles.pill,
                                      {
                                        borderColor: selected
                                          ? colors.accent
                                          : colors.hairlineStrong,
                                        backgroundColor: selected
                                          ? colors.selection
                                          : "transparent",
                                      },
                                    ]}
                                    testID={`mobile-canvas-board-card-status-${taskKey}-${statusOption.id}`}
                                  >
                                    <Text
                                      style={[
                                        styles.pillLabel,
                                        {
                                          color: selected ? colors.accent : colors.textSecondary,
                                        },
                                      ]}
                                    >
                                      {statusOption.label}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                            {prevPhase !== undefined || nextPhase !== undefined ? (
                              <View style={styles.pillRow}>
                                {prevPhase === undefined ? null : (
                                  <Pressable
                                    accessibilityRole="button"
                                    disabled={busy}
                                    onPress={() =>
                                      void apply(
                                        moveBoardCard(block, task.taskId, {
                                          phaseId: prevPhase.phaseId,
                                        }),
                                      )
                                    }
                                    style={[
                                      styles.pill,
                                      { backgroundColor: colors.control, borderColor: colors.edge },
                                    ]}
                                    testID={`mobile-canvas-board-move-card-prev-${taskKey}`}
                                  >
                                    <Text style={[styles.pillLabel, { color: colors.textPrimary }]}>
                                      ← {prevPhase.title}
                                    </Text>
                                  </Pressable>
                                )}
                                {nextPhase === undefined ? null : (
                                  <Pressable
                                    accessibilityRole="button"
                                    disabled={busy}
                                    onPress={() =>
                                      void apply(
                                        moveBoardCard(block, task.taskId, {
                                          phaseId: nextPhase.phaseId,
                                        }),
                                      )
                                    }
                                    style={[
                                      styles.pill,
                                      { backgroundColor: colors.control, borderColor: colors.edge },
                                    ]}
                                    testID={`mobile-canvas-board-move-card-next-${taskKey}`}
                                  >
                                    <Text style={[styles.pillLabel, { color: colors.textPrimary }]}>
                                      {nextPhase.title} →
                                    </Text>
                                  </Pressable>
                                )}
                              </View>
                            ) : null}
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                );
              })
            )}

            {editable ? (
              <View style={styles.addCardBox}>
                <TextInput
                  onChangeText={(value) =>
                    setDraftCards((current) => ({ ...current, [phaseKey]: value }))
                  }
                  placeholder={MOBILE_COPY.canvasBoardAddCardPlaceholder}
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.instrumentWell,
                      borderColor: colors.edge,
                    },
                  ]}
                  testID={`mobile-canvas-board-add-card-input-${phaseKey}`}
                  value={draftCards[phaseKey] ?? ""}
                />
                <TextInput
                  onChangeText={(value) =>
                    setDraftNotes((current) => ({ ...current, [phaseKey]: value }))
                  }
                  placeholder={MOBILE_COPY.canvasBoardCardNotesPlaceholder}
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.instrumentWell,
                      borderColor: colors.edge,
                    },
                  ]}
                  testID={`mobile-canvas-board-add-card-notes-${phaseKey}`}
                  value={draftNotes[phaseKey] ?? ""}
                />
                <ToolButton
                  disabled={busy}
                  label={MOBILE_COPY.canvasBoardAddCard}
                  onPress={() =>
                    void apply(
                      addBoardCard(block, {
                        phaseId: phase.phaseId,
                        title: draftCards[phaseKey] ?? "",
                        notes: draftNotes[phaseKey],
                      }),
                      () => {
                        setDraftCards((current) => ({ ...current, [phaseKey]: "" }));
                        setDraftNotes((current) => ({ ...current, [phaseKey]: "" }));
                      },
                    )
                  }
                  testID={`mobile-canvas-board-add-card-submit-${phaseKey}`}
                />
              </View>
            ) : null}
          </View>
        );
      })}

      {editable ? (
        <View style={styles.addColumnRow}>
          <TextInput
            onChangeText={setNewColumnTitle}
            placeholder={MOBILE_COPY.canvasBoardAddColumnPlaceholder}
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.input,
              styles.flexInput,
              {
                color: colors.textPrimary,
                backgroundColor: colors.instrumentWell,
                borderColor: colors.edge,
              },
            ]}
            testID="mobile-canvas-board-add-column-input"
            value={newColumnTitle}
          />
          <ToolButton
            disabled={busy}
            label={MOBILE_COPY.canvasBoardAddColumn}
            onPress={() =>
              void apply(addBoardColumn(block, newColumnTitle), () => setNewColumnTitle(""))
            }
            testID="mobile-canvas-board-add-column-submit"
          />
        </View>
      ) : null}
    </View>
  );
}

function SmallIconAction(props: {
  readonly icon: "chevron-up" | "chevron-down" | "create-outline" | "close-circle-outline";
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      hitSlop={6}
      onPress={props.onPress}
      style={styles.iconButton}
      testID={props.testID}
    >
      <Icon color={colors.textSecondary} name={props.icon} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  boardTitle: {
    fontSize: typography.title.fontSize,
    fontWeight: typography.title.fontWeight,
  },
  notice: { fontSize: typography.caption.fontSize },
  column: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: space.sm,
    gap: space.sm,
  },
  columnHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  columnTitle: {
    flex: 1,
    fontSize: typography.body.fontSize,
    fontWeight: "600",
  },
  iconActions: { flexDirection: "row", alignItems: "center", gap: space.xs },
  iconButton: {
    minWidth: 32,
    minHeight: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyCards: { fontSize: typography.caption.fontSize },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    padding: space.sm,
    gap: space.xs,
  },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: space.xs },
  cardBody: { flex: 1, gap: 2 },
  cardTitle: { fontSize: typography.body.fontSize, fontWeight: "500" },
  cardNotes: { fontSize: typography.detail.fontSize },
  cardMeta: { fontSize: typography.meta.fontSize },
  cardControls: { gap: space.xs, marginTop: 2 },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  pill: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
  },
  pillLabel: { fontSize: typography.caption.fontSize, fontWeight: "500" },
  addCardBox: { gap: space.xs, paddingTop: space.xs },
  inlineForm: { flex: 1, gap: space.xs },
  actionRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  addColumnRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  flexInput: { flex: 1 },
  input: {
    minHeight: 40,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    fontSize: typography.detail.fontSize,
  },
});
