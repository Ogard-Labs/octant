import { ToolButton } from "../ui/ToolButton";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  executeMobileThreadPlanCommand,
  readMobileThreadPlan,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ThreadPlan, ThreadPlanStep, ThreadPlanStepStatus } from "@octant/contracts";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import type { MobileIconName } from "../ui/symbols";
import { Text } from "../ui/Text";
import { transcriptTarget } from "../ui/transcriptLayout";
import { AskAnswers, AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { t, tShared } from "../language/translate";

const STEP_ICON: Readonly<Record<ThreadPlanStepStatus, MobileIconName>> = {
  pending: "ellipse-outline",
  "in-progress": "play-circle",
  done: "checkmark-circle",
  dropped: "close-circle-outline",
};

interface StepAction {
  readonly label: string;
  readonly status: ThreadPlanStepStatus;
}

const REOPEN: ReadonlyArray<StepAction> = [
  { label: MOBILE_COPY.threadPlanReopen, status: "pending" },
];
const DROP: StepAction = { label: MOBILE_COPY.threadPlanDrop, status: "dropped" };

/** What a person can do with a step, each named for where it takes the step. */
const STEP_ACTIONS: Readonly<Record<ThreadPlanStepStatus, ReadonlyArray<StepAction>>> = {
  pending: [DROP, { label: MOBILE_COPY.threadPlanStart, status: "in-progress" }],
  "in-progress": [DROP, { label: MOBILE_COPY.threadPlanFinish, status: "done" }],
  done: REOPEN,
  dropped: REOPEN,
};

export interface MobileThreadPlanState {
  readonly plan: ThreadPlan | null | undefined;
  readonly setOverride: (plan: ThreadPlan) => void;
  readonly reload: () => Promise<void>;
}

/**
 * Polls one thread's active ThreadPlan (`GET /api/plans`) so proposed-plan asks
 * inside `<WaitingAsks>` and an approved plan's line outside `<WaitingAsks>`
 * share a single network poll.
 */
export function useMobileThreadPlan(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly threadId: string | undefined;
  readonly enabled: boolean;
  readonly refreshIntervalMs?: number;
}): MobileThreadPlanState {
  const { transport, threadId, enabled, refreshIntervalMs } = input;
  const load = useCallback(async (): Promise<ThreadPlan | null> => {
    if (!enabled || transport === undefined || threadId === undefined) return null;
    const read = await readMobileThreadPlan(transport, threadId);
    // Only the computer's own answer says there is no plan; a failed read is
    // thrown so the last plan stays on screen.
    if (read.status !== "ready") throw new Error(read.message);
    return read.projection.plan;
  }, [enabled, threadId, transport]);
  const resource = usePolledResource(load, {
    intervalMs: refreshIntervalMs ?? 5_000,
    enabled,
  });
  const [override, setOverrideState] = useState<
    { readonly threadId: string; readonly plan: ThreadPlan } | undefined
  >();

  const currentOverride =
    override !== undefined && threadId !== undefined && override.threadId === threadId
      ? override.plan
      : undefined;

  const plan =
    !enabled || threadId === undefined
      ? null
      : currentOverride !== undefined &&
          resource.value !== undefined &&
          resource.value !== null &&
          currentOverride.version >= resource.value.version
        ? currentOverride
        : resource.value;

  const setOverride = useCallback(
    (next: ThreadPlan) => {
      if (threadId !== undefined) setOverrideState({ threadId, plan: next });
    },
    [threadId],
  );

  return { plan, setOverride, reload: resource.reload };
}

export interface InlineThreadPlanProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** True only for a Full host-person paired device when mutations are enabled. */
  readonly canMutate: boolean;
  /**
   * Filters which plan status this mount renders so proposed plans sit inside
   * `<WaitingAsks>` while an approved plan's progress sits outside the ask stack.
   */
  readonly phase?: "proposed" | "approved" | "all";
  /** Shared plan state from `useMobileThreadPlan` to avoid duplicate polling. */
  readonly state?: MobileThreadPlanState;
  readonly refreshIntervalMs?: number;
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * Displays a folder or checkout thread's active ThreadPlan inline (`GET /api/plans`).
 * Proposed plans appear in the locked ask-card family with Approve / Withdraw
 * for Full host-person sessions; an approved plan is one line that opens its
 * steps, where each has its own named actions.
 */
export function InlineThreadPlan(props: InlineThreadPlanProps) {
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const ownState = useMobileThreadPlan({
    transport: props.transport,
    threadId: props.threadId,
    enabled: props.state === undefined,
    ...(props.refreshIntervalMs === undefined
      ? {}
      : { refreshIntervalMs: props.refreshIntervalMs }),
  });
  const planState = props.state ?? ownState;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();

  const plan = planState.plan;
  const phase = props.phase ?? "all";
  // The sheet leaves with the approved plan, and only a tap opens it again.
  const approved = plan?.status === "approved";
  useEffect(() => {
    if (!approved) setOpen(false);
  }, [approved]);

  if (plan === undefined || plan === null || plan.status === "withdrawn") return null;
  if (phase === "proposed" && plan.status !== "proposed") return null;
  if (phase === "approved" && plan.status !== "approved") return null;

  const approve = async () => {
    if (!props.canMutate || busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const outcome = await decideWithConfirmation({
        authenticator,
        reason: "approve",
        send: () =>
          executeMobileThreadPlanCommand(props.transport, {
            kind: "approve-thread-plan",
            threadId: plan.threadId,
            expectedVersion: plan.version,
            planId: plan.id,
            revisionId: plan.revisionId,
          }),
      });
      if (outcome.status === "blocked") {
        setNotice(outcome.message);
      } else if (outcome.value.status === "updated") {
        planState.setOverride(outcome.value.projection.plan);
        void planState.reload();
      } else {
        setNotice(outcome.value.message);
      }
    } catch {
      setNotice(t("Could not approve the plan."));
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    if (!props.canMutate || busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await executeMobileThreadPlanCommand(props.transport, {
        kind: "withdraw-thread-plan",
        threadId: plan.threadId,
        expectedVersion: plan.version,
        planId: plan.id,
      });
      if (result.status === "updated") {
        planState.setOverride(result.projection.plan);
        void planState.reload();
      } else {
        setNotice(result.message);
      }
    } catch {
      setNotice(t("Could not withdraw the plan."));
    } finally {
      setBusy(false);
    }
  };

  const setStepStatus = async (step: ThreadPlanStep, status: ThreadPlanStepStatus) => {
    if (!props.canMutate || busy || plan.status !== "approved") return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await executeMobileThreadPlanCommand(props.transport, {
        kind: "set-thread-plan-step-status",
        threadId: plan.threadId,
        expectedVersion: plan.version,
        planId: plan.id,
        stepId: step.stepId,
        status,
      });
      if (result.status === "updated") {
        planState.setOverride(result.projection.plan);
        void planState.reload();
      } else {
        setNotice(result.message);
      }
    } catch {
      setNotice(t("Could not update that step."));
    } finally {
      setBusy(false);
    }
  };

  const stepTone = (status: ThreadPlanStepStatus): string =>
    status === "done"
      ? colors.success
      : status === "in-progress"
        ? colors.progress
        : colors.textTertiary;

  const stepBody = (step: ThreadPlanStep, state?: string) => (
    <>
      <Icon color={stepTone(step.status)} name={STEP_ICON[step.status]} size={16} />
      <View style={styles.stepTextWrap}>
        <Text
          style={[
            styles.stepTitle,
            { color: step.status === "done" ? colors.textTertiary : colors.textPrimary },
          ]}
        >
          {formatScreenshotSafeLabel(step.title)}
        </Text>
        {step.rationale === undefined ? null : (
          <Text style={[styles.stepRationale, { color: colors.textSecondary }]}>
            {formatScreenshotSafeLabel(step.rationale)}
          </Text>
        )}
        {state === undefined ? null : (
          <Text style={[styles.stepRationale, { color: colors.textSecondary }]}>{state}</Text>
        )}
      </View>
    </>
  );

  if (plan.status === "proposed") {
    return (
      <AskSlot>
        <AskCard
          accessibilityLabel={t`Proposed plan: ${formatScreenshotSafeLabel(plan.title)}`}
          testID="mobile-thread-plan-proposed"
        >
          <AskCardHead kind="question" label={t("Proposed plan")} />
          <Text style={[styles.planTitle, { color: colors.textStrong }]}>
            {formatScreenshotSafeLabel(plan.title)}
          </Text>
          <View style={styles.steps}>
            {plan.steps.map((step) => (
              <View
                key={String(step.stepId)}
                style={styles.stepRow}
                testID={`mobile-thread-plan-step-${String(step.stepId)}`}
              >
                {stepBody(step)}
              </View>
            ))}
          </View>
          {props.canMutate ? (
            <AskAnswers
              wayOut={
                <ToolButton
                  label={t("Withdraw")}
                  disabled={busy}
                  onPress={() => void withdraw()}
                  quiet
                  testID="mobile-thread-plan-withdraw"
                />
              }
            >
              <ToolButton
                ask
                label={t("Approve plan")}
                disabled={busy}
                onPress={() => void approve()}
                testID="mobile-thread-plan-approve"
              />
            </AskAnswers>
          ) : null}
          {notice === undefined ? null : (
            <Text style={[styles.notice, { color: colors.textSecondary }]}>{tShared(notice)}</Text>
          )}
        </AskCard>
      </AskSlot>
    );
  }

  // A dropped step is no longer part of the plan, so it is in neither number.
  const counted = plan.steps.filter((step) => step.status !== "dropped");
  const done = counted.filter((step) => step.status === "done").length;
  const currentIndex = counted.findIndex((step) => step.status !== "done");
  const current = counted[currentIndex];
  const progress =
    current === undefined
      ? MOBILE_COPY.threadPlanDone
      : MOBILE_COPY.threadPlanStep(currentIndex + 1, counted.length);
  const line = `${progress} · ${formatScreenshotSafeLabel(current?.title ?? plan.title)}`;

  return (
    <>
      <Pressable
        accessibilityHint={MOBILE_COPY.threadPlanHint}
        accessibilityLabel={line}
        accessibilityRole="button"
        onPress={() => {
          setChosen(current === undefined ? undefined : String(current.stepId));
          setNotice(undefined);
          setOpen(true);
        }}
        style={styles.line}
        testID="mobile-thread-plan-approved"
      >
        <Icon
          color={current === undefined ? colors.success : colors.textSecondary}
          name={current === undefined ? "checkmark-circle-outline" : "checkbox-outline"}
          size={16}
        />
        <Text numberOfLines={1} style={[styles.lineText, { color: colors.textSecondary }]}>
          {line}
        </Text>
        <Icon color={colors.textSecondary} name="chevron-forward" size={14} />
      </Pressable>
      <BottomSheet
        onClose={() => setOpen(false)}
        testID="mobile-thread-plan-sheet"
        title={MOBILE_COPY.threadPlan}
        visible={open}
      >
        <ScrollView contentContainerStyle={styles.sheet}>
          <Text style={[styles.sheetTitle, { color: colors.textStrong }]}>
            {formatScreenshotSafeLabel(plan.title)}
          </Text>
          <Text style={[styles.progressMeta, { color: colors.textSecondary }]}>
            {MOBILE_COPY.threadPlanDoneOf(done, counted.length)}
          </Text>
          {plan.steps.map((step) => {
            const id = String(step.stepId);
            const title = formatScreenshotSafeLabel(step.title);
            const state = MOBILE_COPY.threadPlanStepState[step.status];
            const expanded = props.canMutate && chosen === id;
            return (
              <View key={id} style={[styles.sheetStep, { borderTopColor: colors.edge }]}>
                <Pressable
                  accessibilityLabel={`${state}, ${title}`}
                  accessibilityRole={props.canMutate ? "button" : "text"}
                  accessibilityState={props.canMutate ? { expanded } : undefined}
                  disabled={!props.canMutate}
                  onPress={() => setChosen(expanded ? undefined : id)}
                  style={styles.sheetStepRow}
                  testID={`mobile-thread-plan-step-${id}`}
                >
                  {stepBody(step, state)}
                </Pressable>
                {expanded ? (
                  <View style={styles.stepActions}>
                    {STEP_ACTIONS[step.status].map((action) => (
                      <ToolButton
                        accessibilityLabel={`${action.label}: ${title}`}
                        disabled={busy}
                        key={action.label}
                        label={action.label}
                        onPress={() => void setStepStatus(step, action.status)}
                        testID={`mobile-thread-plan-step-${id}-${action.status}`}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
          {notice === undefined ? null : (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.notice, { color: colors.textSecondary }]}
            >
              {tShared(notice)}
            </Text>
          )}
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  line: {
    minHeight: transcriptTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  lineText: { ...typography.caption, flex: 1, fontVariant: ["tabular-nums"] },
  sheet: { paddingHorizontal: space.md, paddingBottom: space.lg },
  sheetTitle: { ...typography.rowLabel, fontWeight: "600" },
  sheetStep: { borderTopWidth: StyleSheet.hairlineWidth },
  sheetStepRow: {
    minHeight: transcriptTarget,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingVertical: 12,
  },
  stepActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.sm,
    paddingBottom: space.sm,
  },
  planTitle: {
    flex: 1,
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "600",
  },
  progressMeta: {
    fontSize: typography.caption.fontSize,
    fontVariant: ["tabular-nums"],
    paddingBottom: space.sm,
  },
  steps: {
    gap: space.xs,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingVertical: 2,
  },
  stepTextWrap: {
    flex: 1,
    gap: 2,
  },
  stepTitle: {
    fontSize: typography.detail.fontSize,
    lineHeight: 19,
  },
  stepRationale: {
    fontSize: typography.caption.fontSize,
    lineHeight: 17,
  },
  actions: {
    justifyContent: "flex-end",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingTop: space.xs,
  },
  notice: {
    fontSize: typography.caption.fontSize,
  },
});
