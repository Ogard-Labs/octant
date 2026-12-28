import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { decodeCodeThreadId } from "@octant/contracts";
import type {
  Playbook,
  PlaybookPersonCommand,
  PlaybookRun,
  PlaybookRunStepState,
} from "@octant/contracts/playbook";
import { playbookStepAttemptsAllowed } from "@octant/domain/playbook-policy";
import { useTheme } from "../../design-system/theme";
import { radii, space, typography } from "../../design-system/tokens";
import { AskCard, AskCardHead, AskWell } from "../surfaces/AskCard";
import { AskSlot } from "../surfaces/AskSlot";
import { BottomSheet } from "../ui/BottomSheet";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { routineScopeLabel, type ThreadRoutineScope } from "./threadRoutineScope";
import type { CoordinatorPlaybooksState, WaitingPlaybookAsk } from "./useCoordinatorPlaybooks";
import { t, tShared } from "../language/translate";

const STEP_STATE_WORDS: Readonly<Record<PlaybookRunStepState["status"], string>> = {
  pending: t("Not started"),
  running: t("Working"),
  "waiting-for-person": t("Needs you"),
  done: t("Finished"),
  unanswered: t("Unanswered"),
  failed: t("Failed"),
};

const RESULT_SOURCE_WORDS: Readonly<
  Record<NonNullable<PlaybookRunStepState["resultSource"]>, string>
> = {
  helper: t("result from a helper"),
  coordinator: t("result from the coordinator"),
  person: t("answered by you"),
  agent: t("answered by an agent"),
};

function stepStateText(state: PlaybookRunStepState | undefined): string {
  const status = state?.status ?? "pending";
  const parts = [STEP_STATE_WORDS[status]];
  if (state?.resultSource !== undefined) parts.push(RESULT_SOURCE_WORDS[state.resultSource]);
  if (state?.unanswered === "timed-out") parts.push(t("timed out"));
  else if (state?.unanswered === "withdrawn") parts.push(t("withdrawn"));
  if (state?.failure !== undefined) {
    if (state.failure.reason === "timed-out") parts.push(t("timed out"));
    else if (state.failure.reason === "result-mismatch") parts.push(t("result mismatch"));
    if (state.failure.detail !== undefined) parts.push(state.failure.detail);
  }
  return parts.join(" · ");
}

function PlaybookQuestionBody(props: {
  readonly ask: WaitingPlaybookAsk;
  readonly busy: boolean;
  readonly canAct: boolean;
  readonly onAct: (command: PlaybookPersonCommand) => void;
}) {
  const { colors } = useTheme();
  const { ask } = props;
  const question = ask.step.question;
  const [selectedChoice, setSelectedChoice] = useState<string>(question?.choices[0] ?? "");
  const [reason, setReason] = useState("");
  if (question === undefined) return null;
  const reasonAllowed = question.reasonAllowed !== false;

  return (
    <View style={styles.questionBody}>
      <Text style={[styles.stepTitle, { color: colors.textStrong }]}>
        {ask.run.name} · {ask.step.title}
      </Text>
      <AskWell copyable value={ask.step.instructions} />
      {ask.state.deadline === undefined ? null : (
        <Text style={[styles.meta, { color: colors.textSecondary }]}>
          {t`Deadline: ${ask.state.deadline}`}
        </Text>
      )}
      {props.canAct ? (
        <>
          <View style={styles.choices}>
            {question.choices.map((choice) => {
              const active = selectedChoice === choice;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active, disabled: props.busy }}
                  disabled={props.busy}
                  key={choice}
                  onPress={() => setSelectedChoice(choice)}
                  style={[
                    styles.choicePill,
                    {
                      borderColor: active ? colors.accent : colors.hairlineStrong,
                      backgroundColor: active ? colors.control : colors.surface,
                    },
                  ]}
                  testID={`mobile-playbook-choice-${choice}`}
                >
                  <Text
                    style={[
                      styles.choiceLabel,
                      { color: active ? colors.textStrong : colors.textPrimary },
                    ]}
                  >
                    {choice}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {reasonAllowed ? (
            <TextInput
              accessibilityLabel={t("Reason (optional)")}
              editable={!props.busy}
              onChangeText={setReason}
              placeholder={t("Optional reason")}
              placeholderTextColor={colors.textTertiary}
              style={[
                styles.reasonInput,
                {
                  color: colors.textPrimary,
                  borderColor: colors.hairlineStrong,
                  backgroundColor: colors.instrumentWell,
                },
              ]}
              testID="mobile-playbook-answer-reason"
              value={tShared(reason)}
            />
          ) : null}
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: props.busy }}
              disabled={props.busy}
              onPress={() =>
                props.onAct({
                  kind: "withdraw-step",
                  threadId: ask.run.threadId,
                  playbookRunId: ask.run.playbookRunId,
                  step: ask.stepNumber,
                })
              }
              style={[
                styles.secondaryButton,
                { borderColor: colors.hairlineStrong, opacity: props.busy ? 0.5 : 1 },
              ]}
              testID="mobile-playbook-withdraw"
            >
              <Text style={[styles.secondaryLabel, { color: colors.textPrimary }]}>
                {t("Withdraw")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: props.busy || selectedChoice === "" }}
              disabled={props.busy || selectedChoice === ""}
              onPress={() =>
                props.onAct({
                  kind: "answer-step",
                  threadId: ask.run.threadId,
                  playbookRunId: ask.run.playbookRunId,
                  step: ask.stepNumber,
                  choice: selectedChoice,
                  ...(reason.trim() === "" ? {} : { reason: reason.trim() }),
                })
              }
              style={[
                styles.primaryButton,
                {
                  backgroundColor: colors.proceedFill,
                  opacity: props.busy || selectedChoice === "" ? 0.5 : 1,
                },
              ]}
              testID="mobile-playbook-answer-submit"
            >
              <Text style={[styles.primaryLabel, { color: colors.proceedLabel }]}>
                {t("Answer")}
              </Text>
            </Pressable>
          </View>
        </>
      ) : (
        <Text style={[styles.meta, { color: colors.textSecondary }]}>
          {t("Answer at a window on this computer.")}
        </Text>
      )}
    </View>
  );
}

/**
 * Surfaces pending playbook ask steps inside `<WaitingAsks>` using the locked
 * `AskCard` recipe.
 */
export function PlaybookAskCards(props: {
  readonly playbooks: CoordinatorPlaybooksState;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly allowMutations?: boolean;
}) {
  const canAct =
    props.actsAsHostPerson &&
    !props.watchingOnly &&
    props.allowMutations !== false &&
    !props.playbooks.readProblem;
  if (props.playbooks.waitingAsks.length === 0) return null;
  return (
    <>
      {props.playbooks.waitingAsks.map((ask) => (
        <AskSlot key={`${String(ask.run.playbookRunId)}:${String(ask.stepNumber)}`}>
          <AskCard
            accessibilityLabel={t`Playbook question: ${ask.step.title}`}
            testID={`mobile-playbook-ask-${String(ask.run.playbookRunId)}-${String(ask.stepNumber)}`}
          >
            <AskCardHead kind="question" label={t("Playbook question")} />
            <PlaybookQuestionBody
              ask={ask}
              busy={props.playbooks.busy}
              canAct={canAct}
              onAct={(command) => void props.playbooks.execute(command)}
            />
          </AskCard>
        </AskSlot>
      ))}
    </>
  );
}

/**
 * Sheet listing a coordinator's active playbook runs (with step states, Retry
 * step, Stop run, and inline ask answers) and its Project's saved playbooks
 * (with confirmed Delete for host-person sessions).
 */
export function CoordinatorPlaybooksSheet(props: {
  readonly scope?: ThreadRoutineScope;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly coordinatorThreadId: string;
  readonly playbooks: CoordinatorPlaybooksState;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly allowMutations?: boolean;
}) {
  const { colors } = useTheme();
  const { scope, playbooks } = props;
  const disconnected = props.allowMutations === false || scope?.connected === false;
  const problem =
    playbooks.readProblem === "refused"
      ? t("This computer has not granted access to these playbooks. Check access on the computer.")
      : disconnected
        ? t("Reconnect to check playbook runs and make changes.")
        : playbooks.readProblem === "failed"
          ? t("Refresh to check the latest playbook steps before making changes.")
          : !props.actsAsHostPerson || props.watchingOnly
            ? t("This session is view-only. Manage playbooks on the computer.")
            : undefined;
  const canAct = problem === undefined;
  const view = props.playbooks.view;
  const liveRuns = props.playbooks.liveRuns;
  const settledRuns = (view?.runs ?? []).filter((run) => run.settled !== undefined);

  const confirmStopRun = (run: PlaybookRun) => {
    Alert.alert(t("Stop playbook run?"), t`Stop "${run.name}"? Remaining steps will not run.`, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Stop run"),
        style: "destructive",
        onPress: () =>
          void props.playbooks.execute({
            kind: "stop-playbook-run",
            threadId: run.threadId,
            playbookRunId: run.playbookRunId,
          }),
      },
    ]);
  };

  const confirmDeletePlaybook = (playbook: Playbook) => {
    Alert.alert(t("Delete playbook?"), t`Remove "${playbook.name}" from this Project?`, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Delete"),
        style: "destructive",
        onPress: () =>
          void props.playbooks.execute({
            kind: "delete-playbook",
            threadId: decodeCodeThreadId(props.coordinatorThreadId),
            name: playbook.name,
          }),
      },
    ]);
  };

  return (
    <BottomSheet
      onClose={props.onClose}
      testID="mobile-coordinator-playbooks-sheet"
      title={t("Playbooks")}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.sheetContent}>
        {scope === undefined ? null : (
          <Text style={[styles.meta, { color: colors.textSecondary }]}>
            {routineScopeLabel(scope)}
          </Text>
        )}
        {problem === undefined ? null : (
          <View style={styles.section}>
            <Text style={[styles.meta, { color: colors.warning }]} accessibilityLiveRegion="polite">
              {problem}
            </Text>
            <ToolButton
              label={t("Refresh")}
              onPress={() => {
                if (disconnected) scope?.onRefresh();
                playbooks.refresh();
              }}
              testID="mobile-playbooks-refresh"
            />
          </View>
        )}
        {props.playbooks.message === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.message, { color: colors.warning }]}
            testID="mobile-playbooks-message"
          >
            {tShared(props.playbooks.message)}
          </Text>
        )}
        {view === undefined ? (
          problem === undefined ? (
            <Text style={[styles.empty, { color: colors.textSecondary }]}>
              {t("Loading playbooks…")}
            </Text>
          ) : null
        ) : (
          <>
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                {t("Runs")}
              </Text>
              {liveRuns.length === 0 ? (
                <Text style={[styles.empty, { color: colors.textSecondary }]}>
                  {t("No playbook is running.")}
                </Text>
              ) : (
                liveRuns.map((run) => (
                  <View
                    key={String(run.playbookRunId)}
                    style={[
                      styles.runCard,
                      { backgroundColor: colors.surface, borderColor: colors.hairlineStrong },
                    ]}
                    testID={`mobile-playbook-run-${String(run.playbookRunId)}`}
                  >
                    <View style={styles.runHeader}>
                      <Text style={[styles.runName, { color: colors.textStrong }]}>{run.name}</Text>
                      {canAct ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={props.playbooks.busy}
                          onPress={() => confirmStopRun(run)}
                          style={[
                            styles.compactButton,
                            {
                              borderColor: colors.hairlineStrong,
                              opacity: props.playbooks.busy ? 0.5 : 1,
                            },
                          ]}
                          testID={`mobile-playbook-stop-${String(run.playbookRunId)}`}
                        >
                          <Text style={[styles.compactLabel, { color: colors.textPrimary }]}>
                            {t("Stop run…")}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={styles.stepList}>
                      {run.steps.map((step, index) => {
                        const stepNumber = index + 1;
                        const stepState = run.stepStates.find((entry) => entry.step === stepNumber);
                        const status = stepState?.status ?? "pending";
                        const canRetry =
                          canAct &&
                          status === "failed" &&
                          stepState !== undefined &&
                          stepState.attempt >= playbookStepAttemptsAllowed(step, stepState);
                        return (
                          <View
                            key={stepNumber}
                            style={[styles.stepRow, { borderTopColor: colors.hairline }]}
                          >
                            <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>
                              {String(stepNumber)}. {step.title}
                            </Text>
                            <Text style={[styles.meta, { color: colors.textSecondary }]}>
                              {stepStateText(stepState)}
                            </Text>
                            {stepState?.failure?.errors !== undefined &&
                            stepState.failure.errors.length > 0 ? (
                              <Text style={[styles.meta, { color: colors.danger }]}>
                                {stepState.failure.errors.join("\n")}
                              </Text>
                            ) : null}
                            {canRetry ? (
                              <Pressable
                                accessibilityLabel={t`Retry step: ${step.title}`}
                                accessibilityRole="button"
                                disabled={props.playbooks.busy}
                                onPress={() =>
                                  void props.playbooks.execute({
                                    kind: "retry-step",
                                    threadId: run.threadId,
                                    playbookRunId: run.playbookRunId,
                                    step: stepNumber,
                                  })
                                }
                                style={[
                                  styles.compactButton,
                                  {
                                    alignSelf: "flex-start",
                                    borderColor: colors.hairlineStrong,
                                    opacity: props.playbooks.busy ? 0.5 : 1,
                                  },
                                ]}
                                testID={`mobile-playbook-retry-${String(run.playbookRunId)}-${String(stepNumber)}`}
                              >
                                <Text style={[styles.compactLabel, { color: colors.textPrimary }]}>
                                  {t("Retry step")}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ))
              )}
            </View>
            {settledRuns.length === 0 ? null : (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  {t("Recent runs")}
                </Text>
                {settledRuns.slice(0, 5).map((run) => {
                  const doneCount = run.stepStates.filter(
                    (entry) => entry.status === "done",
                  ).length;
                  return (
                    <View
                      key={String(run.playbookRunId)}
                      style={[
                        styles.savedRow,
                        { backgroundColor: colors.surface, borderColor: colors.hairline },
                      ]}
                    >
                      <View style={styles.savedBody}>
                        <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>
                          {run.name}
                        </Text>
                        <Text style={[styles.meta, { color: colors.textSecondary }]}>
                          {run.settled?.status === "completed"
                            ? t`Completed · ${String(doneCount)}/${String(run.steps.length)} steps`
                            : t`Stopped · ${String(doneCount)}/${String(run.steps.length)} steps`}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                {t("Saved playbooks")}
              </Text>
              {view.playbooks.length === 0 ? (
                <Text style={[styles.empty, { color: colors.textSecondary }]}>
                  {t("This Project has no playbooks. Ask the coordinator to save a plan as one.")}
                </Text>
              ) : (
                view.playbooks.map((playbook) => (
                  <View
                    key={String(playbook.id)}
                    style={[
                      styles.savedRow,
                      { backgroundColor: colors.surface, borderColor: colors.hairline },
                    ]}
                    testID={`mobile-playbook-saved-${playbook.name}`}
                  >
                    <View style={styles.savedBody}>
                      <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>
                        {playbook.name}
                      </Text>
                      <Text style={[styles.meta, { color: colors.textSecondary }]}>
                        {playbook.steps.length === 1
                          ? t`${playbook.steps.length} step`
                          : t`${playbook.steps.length} steps`}
                      </Text>
                    </View>
                    {canAct ? (
                      <Pressable
                        accessibilityLabel={t`Delete ${playbook.name}`}
                        accessibilityRole="button"
                        disabled={props.playbooks.busy}
                        onPress={() => confirmDeletePlaybook(playbook)}
                        style={[
                          styles.compactButton,
                          {
                            borderColor: colors.hairlineStrong,
                            opacity: props.playbooks.busy ? 0.5 : 1,
                          },
                        ]}
                        testID={`mobile-playbook-delete-${playbook.name}`}
                      >
                        <Text style={[styles.compactLabel, { color: colors.danger }]}>
                          {t("Delete")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetContent: {
    paddingBottom: space.xl,
    gap: space.md,
  },
  section: {
    gap: space.sm,
  },
  sectionTitle: {
    fontSize: typography.section.fontSize,
    fontWeight: typography.section.fontWeight,
  },
  message: {
    fontSize: typography.caption.fontSize,
    lineHeight: 18,
  },
  empty: {
    fontSize: typography.body.fontSize,
    lineHeight: 20,
  },
  runCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: space.md,
    gap: space.sm,
  },
  runHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  runName: {
    flex: 1,
    fontSize: typography.body.fontSize,
    fontWeight: "600",
  },
  stepList: {
    gap: space.xs,
  },
  stepRow: {
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: space.xs,
  },
  stepTitle: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "600",
  },
  meta: {
    fontSize: typography.caption.fontSize,
    lineHeight: 18,
  },
  savedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    padding: space.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  savedBody: {
    flex: 1,
    gap: 2,
  },
  questionBody: {
    gap: space.sm,
  },
  choices: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  choicePill: {
    minHeight: 44,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    justifyContent: "center",
  },
  choiceLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  reasonInput: {
    minHeight: 44,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    fontSize: typography.body.fontSize,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  primaryButton: {
    minHeight: 44,
    flexGrow: 1,
    maxWidth: "100%",
    paddingHorizontal: space.md,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "600",
  },
  secondaryButton: {
    minHeight: 44,
    flexGrow: 1,
    maxWidth: "100%",
    paddingHorizontal: space.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  compactButton: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  compactLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
});
