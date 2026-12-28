import { useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ThreadGoal, ThreadGoalBudget, ThreadGoalCriterion } from "@octant/contracts";
import {
  goalBudgetDraftFrom,
  goalBudgetFromDraft,
  goalBudgetReading,
  goalLoopPauseText,
  type GoalBudgetDraft,
} from "@octant/domain";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { askFirst } from "../ui/askFirst";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { GOAL_COPY } from "./goalCopy";
import { goalSpent, goalStanding, goalUsed, loopActions, type LoopAction } from "./goalReading";
import { useGoalLoop, type ThreadGoalState } from "./useThreadGoal";
import { spokenLocale, tShared } from "../language/translate";

export interface ThreadGoalSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport | undefined;
  readonly hostLabel: string | undefined;
  readonly state: ThreadGoalState;
  /**
   * The Goal and its loop can be changed here: a folder thread, on a phone that
   * acts as the computer's person and reaches it. A checkout thread's lead sets
   * its Goal, so there it is only read, as on the computer.
   */
  readonly canChange: boolean;
}

/** A thread's Goal on its computer: what it is for, how it stands, and what a person does with it. */
export function ThreadGoalSheet(props: ThreadGoalSheetProps) {
  const { state, canChange } = props;
  const { goal } = state;
  const styles = useGoalStyles();
  const { colors } = useTheme();
  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-thread-goal"
      title={GOAL_COPY.title}
      visible={props.visible}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {state.state === "unsupported" ? (
          <Text style={[styles.pad, styles.note]} testID="mobile-goal-needs-update">
            {GOAL_COPY.needsUpdate(
              formatScreenshotSafeLabel(props.hostLabel ?? GOAL_COPY.thisComputer),
            )}
          </Text>
        ) : state.state === "loading" ? (
          <View style={styles.pad}>
            <ActivityIndicator accessibilityLabel={GOAL_COPY.loading} color={colors.accent} />
          </View>
        ) : state.state === "unavailable" ? (
          <View style={styles.pad}>
            <Text style={styles.note}>{GOAL_COPY.unread}</Text>
            <ToolButton
              label={GOAL_COPY.retry}
              onPress={() => void state.reload()}
              testID="mobile-goal-retry"
            />
          </View>
        ) : (
          <>
            {goal === null ? null : <GoalReading canChange={canChange} goal={goal} state={state} />}
            {goal === null || !canChange ? null : (
              <GoalLoopSection
                enabled={props.visible}
                goal={goal}
                key={String(goal.id)}
                transport={props.transport}
              />
            )}
            {canChange && (goal === null || goal.status === "complete") ? (
              <NewGoal goal={goal} state={state} />
            ) : goal === null ? (
              <Text style={[styles.pad, styles.note]}>{GOAL_COPY.none}</Text>
            ) : null}
            {state.message === undefined ? null : (
              <Text style={[styles.pad, styles.refusal]} testID="mobile-goal-refusal">
                {tShared(state.message)}
              </Text>
            )}
            {goal === null ? null : (
              <Text style={[styles.pad, styles.note]}>{GOAL_COPY.revisions(state.revisions)}</Text>
            )}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

function GoalReading(props: {
  readonly goal: ThreadGoal;
  readonly state: ThreadGoalState;
  readonly canChange: boolean;
}) {
  const { goal, state } = props;
  const styles = useGoalStyles();
  const [revising, setRevising] = useState(false);
  const open = goal.status !== "complete";
  const editing = revising && open && props.canChange;
  const criteria = goal.criteria ?? [];
  return (
    <>
      <View style={styles.pad}>
        <Text style={styles.standing} testID="mobile-goal-status">
          {goalStanding(goal)}
        </Text>
        {editing ? null : (
          <Text accessibilityRole="header" style={styles.objective} testID="mobile-goal-objective">
            {formatScreenshotSafeLabel(goal.objective)}
          </Text>
        )}
      </View>
      {editing ? (
        <ReviseGoal goal={goal} onDone={() => setRevising(false)} state={state} />
      ) : (
        <>
          {props.canChange && open ? (
            <View style={[styles.pad, styles.actions]}>
              {goal.status === "active" || goal.status === "budget-limited" ? (
                <ToolButton
                  disabled={state.pending}
                  label={GOAL_COPY.pause}
                  onPress={() => void state.change("pause")}
                  testID="mobile-goal-pause"
                  tonal
                />
              ) : null}
              {goal.status === "paused" || goal.status === "budget-limited" ? (
                <ToolButton
                  disabled={state.pending}
                  label={GOAL_COPY.resume}
                  onPress={() => void state.change("resume")}
                  testID="mobile-goal-resume"
                  tonal
                />
              ) : null}
              <ToolButton
                disabled={state.pending}
                label={GOAL_COPY.revise}
                onPress={() => {
                  state.clearMessage();
                  setRevising(true);
                }}
                testID="mobile-goal-revise"
                tonal
              />
              <ToolButton
                disabled={state.pending}
                label={GOAL_COPY.finish}
                onPress={() => askToComplete(() => void state.change("complete"))}
                primary
                testID="mobile-goal-complete"
              />
            </View>
          ) : null}
          <ListSection testID="mobile-goal-budget">
            <ListRow
              detail={tShared(goalBudgetReading(goalBudgetDraftFrom(goal.budget)))}
              label={GOAL_COPY.budget}
            />
            <ListRow detail={goalUsed(goal)} label={GOAL_COPY.used} last />
          </ListSection>
        </>
      )}
      {criteria.length === 0 ? null : (
        <ListSection testID="mobile-goal-criteria" title={GOAL_COPY.criteria}>
          {criteria.map((criterion, index) => (
            <Criterion
              criterion={criterion}
              key={criterion.id}
              last={index === criteria.length - 1}
            />
          ))}
        </ListSection>
      )}
    </>
  );
}

function Criterion(props: { readonly criterion: ThreadGoalCriterion; readonly last: boolean }) {
  const { criterion } = props;
  const { colors } = useTheme();
  const styles = useGoalStyles();
  const met = criterion.status === "met";
  const { evidence } = criterion;
  return (
    <View
      accessible
      style={[styles.criterion, props.last ? null : styles.ruled]}
      testID={`mobile-goal-criterion-${criterion.id}`}
    >
      <Icon
        color={met ? colors.success : colors.textTertiary}
        name={met ? "checkmark-circle" : "ellipse-outline"}
        size={18}
        style={styles.mark}
      />
      <View style={styles.criterionText}>
        <Text style={styles.criterionTitle}>{formatScreenshotSafeLabel(criterion.text)}</Text>
        <Text style={[styles.detail, met ? { color: colors.textPrimary } : null]}>
          {met ? GOAL_COPY.met : GOAL_COPY.notMet}
        </Text>
        <Text style={styles.detail}>
          {criterion.check === undefined
            ? GOAL_COPY.byPerson
            : GOAL_COPY.command(formatScreenshotSafeLabel(criterion.check))}
        </Text>
        <Text style={styles.detail}>
          {evidence === undefined
            ? GOAL_COPY.noEvidence
            : GOAL_COPY.evidence(
                GOAL_COPY.evidenceKind[evidence.kind],
                formatScreenshotSafeLabel(evidence.summary),
                observedAt(evidence.observedAt),
              )}
        </Text>
      </View>
    </View>
  );
}

function observedAt(value: string): string {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleString(spokenLocale(), { dateStyle: "medium", timeStyle: "short" })
    : value;
}

function askToComplete(onConfirm: () => void) {
  askFirst({
    title: GOAL_COPY.finishAsk,
    body: GOAL_COPY.finishBody,
    cancel: GOAL_COPY.cancel,
    confirm: GOAL_COPY.finish,
    onConfirm,
  });
}

function NewGoal(props: { readonly goal: ThreadGoal | null; readonly state: ThreadGoalState }) {
  const { state } = props;
  const { colors } = useTheme();
  const styles = useGoalStyles();
  const [objective, setObjective] = useState("");
  const words = objective.trim();
  return (
    <View style={[styles.pad, styles.form]}>
      <Text style={styles.note}>{props.goal === null ? GOAL_COPY.none : GOAL_COPY.complete}</Text>
      <TextInput
        accessibilityLabel={GOAL_COPY.objective}
        editable={!state.pending}
        multiline
        onChangeText={setObjective}
        placeholder={GOAL_COPY.objectivePlaceholder}
        placeholderTextColor={colors.textTertiary}
        style={[styles.input, styles.multiline]}
        testID="mobile-goal-new-objective"
        value={objective}
      />
      <ToolButton
        disabled={state.pending || words.length === 0}
        label={GOAL_COPY.set}
        onPress={() =>
          void state.create(words).then((accepted) => {
            if (accepted) setObjective("");
          })
        }
        primary
        testID="mobile-goal-set"
      />
    </View>
  );
}

const LIMITS = ["turns", "minutes", "tokens"] as const;

function ReviseGoal(props: {
  readonly goal: ThreadGoal;
  readonly state: ThreadGoalState;
  readonly onDone: () => void;
}) {
  const { state } = props;
  const styles = useGoalStyles();
  const [objective, setObjective] = useState(props.goal.objective);
  // As the budget was when the form opened: the Goal is read again meanwhile.
  const [opened] = useState<ThreadGoalBudget>(props.goal.budget);
  const [draft, setDraft] = useState<GoalBudgetDraft>(() => goalBudgetDraftFrom(opened));
  const words = objective.trim();
  const budget = goalBudgetFromDraft(draft, opened);
  const save = async () => {
    if (budget.kind === "invalid" || words.length === 0) return;
    const accepted =
      budget.kind === "unchanged"
        ? await state.revise(words)
        : await state.revise(words, budget.budget);
    if (accepted) props.onDone();
  };
  return (
    <View style={[styles.pad, styles.form]}>
      <Text style={styles.label}>{GOAL_COPY.revisedObjective}</Text>
      <TextInput
        accessibilityLabel={GOAL_COPY.revisedObjective}
        editable={!state.pending}
        multiline
        onChangeText={setObjective}
        style={[styles.input, styles.multiline]}
        testID="mobile-goal-revised-objective"
        value={objective}
      />
      <Text style={styles.label}>{GOAL_COPY.budget}</Text>
      <View style={styles.limits}>
        {LIMITS.map((limit) => (
          <View key={limit} style={styles.limit}>
            <Text style={styles.detail}>{GOAL_COPY[limit]}</Text>
            <TextInput
              accessibilityLabel={GOAL_COPY[limit]}
              editable={!state.pending}
              inputMode="numeric"
              onChangeText={(value) => setDraft((current) => ({ ...current, [limit]: value }))}
              style={styles.input}
              testID={`mobile-goal-budget-${limit}`}
              value={draft[limit]}
            />
          </View>
        ))}
      </View>
      {budget.kind === "invalid" ? (
        <Text accessibilityRole="alert" style={styles.refusal} testID="mobile-goal-budget-invalid">
          {GOAL_COPY.budgetInvalid}
        </Text>
      ) : (
        <Text style={styles.note}>{GOAL_COPY.budgetNote}</Text>
      )}
      <View style={styles.actions}>
        <ToolButton
          disabled={state.pending || words.length === 0 || budget.kind === "invalid"}
          label={GOAL_COPY.save}
          onPress={() => void save()}
          primary
          testID="mobile-goal-save"
        />
        <ToolButton
          disabled={state.pending}
          label={GOAL_COPY.cancel}
          onPress={props.onDone}
          testID="mobile-goal-cancel"
        />
      </View>
    </View>
  );
}

const LOOP_BUTTONS: Readonly<
  Record<LoopAction, { readonly label: string; readonly spoken?: string }>
> = {
  start: { label: GOAL_COPY.loopStart },
  pause: { label: GOAL_COPY.pause, spoken: GOAL_COPY.loopPause },
  resume: { label: GOAL_COPY.resume, spoken: GOAL_COPY.loopResume },
  stop: { label: GOAL_COPY.loopStop, spoken: GOAL_COPY.loopStopSpoken },
  "withhold-tools": { label: GOAL_COPY.loopWithhold },
};

/** What the loop is doing, how much of the budget is left, and how to end it. */
function GoalLoopSection(props: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly goal: ThreadGoal;
  readonly enabled: boolean;
}) {
  const { colors } = useTheme();
  const styles = useGoalStyles();
  const state = useGoalLoop(props);
  const { loop } = state;
  // A finished Goal has nothing to work on, unless its loop still says so.
  if (state.state !== "ready" || (loop === null && props.goal.status === "complete")) return null;
  const spent = goalSpent(props.goal);
  return (
    <ListSection testID="mobile-goal-loop" title={GOAL_COPY.loop}>
      <View style={styles.loop}>
        <Text style={styles.criterionTitle}>
          {loop === null
            ? GOAL_COPY.loopOffer
            : `${GOAL_COPY.loopStatus[loop.status]} · ${GOAL_COPY.loopRounds(loop.roundsRun)}`}
        </Text>
        {loop === null ? (
          <Text style={styles.note}>{GOAL_COPY.loopNote}</Text>
        ) : (
          <>
            {spent.fraction === undefined ? null : (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={styles.track}
              >
                <View
                  style={[
                    styles.fill,
                    {
                      backgroundColor:
                        loop.status === "running" ? colors.accent : colors.textTertiary,
                      width: `${Math.round(spent.fraction * 100)}%`,
                    },
                  ]}
                />
              </View>
            )}
            <Text style={styles.detail}>{spent.text}</Text>
            {loop.pauseReason === undefined ? null : (
              <Text style={styles.note}>{tShared(goalLoopPauseText(loop.pauseReason))}</Text>
            )}
          </>
        )}
        {state.message === undefined ? null : (
          <Text style={styles.refusal} testID="mobile-goal-loop-refusal">
            {tShared(state.message)}
          </Text>
        )}
        {props.goal.status === "complete" ? null : (
          <View style={styles.actions}>
            {loopActions(loop).map((action) => {
              const { label, spoken } = LOOP_BUTTONS[action];
              return (
                <ToolButton
                  accessibilityLabel={spoken ?? label}
                  disabled={
                    state.pending || (action === "withhold-tools" && loop?.ceiling.tools === false)
                  }
                  key={action}
                  label={label}
                  onPress={() => void state.act(action)}
                  testID={`mobile-goal-loop-${action}`}
                  tonal={action !== "withhold-tools"}
                />
              );
            })}
          </View>
        )}
      </View>
    </ListSection>
  );
}

function useGoalStyles() {
  const { colors } = useTheme();
  return useMemo(
    () =>
      StyleSheet.create({
        content: { paddingBottom: space.lg, gap: space.sm },
        pad: {
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
          paddingHorizontal: space.md,
          gap: space.xs,
        },
        standing: {
          ...typography.detail,
          color: colors.textSecondary,
          fontVariant: ["tabular-nums"],
        },
        objective: { ...typography.title, color: colors.textStrong },
        note: { ...typography.detail, color: colors.textSecondary },
        detail: {
          ...typography.detail,
          color: colors.textSecondary,
          fontVariant: ["tabular-nums"],
        },
        refusal: { ...typography.detail, color: colors.danger },
        label: { ...typography.caption, color: colors.textSecondary, fontWeight: "600" },
        form: { gap: space.sm, paddingBottom: space.sm },
        actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
        input: {
          minHeight: 44,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.instrumentWell,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        multiline: { minHeight: 88, textAlignVertical: "top" },
        limits: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
        limit: { flexGrow: 1, flexBasis: 96, gap: space.xs },
        criterion: {
          flexDirection: "row",
          alignItems: "flex-start",
          gap: space.sm,
          marginLeft: space.md,
          paddingRight: space.md,
          paddingVertical: 12,
        },
        ruled: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        mark: { marginTop: 2 },
        criterionText: { flex: 1, gap: 2 },
        criterionTitle: { ...typography.rowLabel, color: colors.textPrimary },
        loop: { padding: space.md, gap: space.sm },
        track: {
          height: 4,
          borderRadius: radii.pill,
          overflow: "hidden",
          backgroundColor: colors.control,
        },
        fill: { height: 4, borderRadius: radii.pill },
      }),
    [colors],
  );
}
