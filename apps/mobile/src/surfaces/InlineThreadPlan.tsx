import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  executeMobileThreadPlanCommand,
  readMobileThreadPlan,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ThreadPlan, ThreadPlanStep, ThreadPlanStepStatus } from "@octant/contracts";
import { radii, space, typography, useTheme } from "../../design-system";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import type { MobileIconName } from "../ui/symbols";
import { Text } from "../ui/Text";
import { AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";

const STEP_ICON: Readonly<Record<ThreadPlanStepStatus, MobileIconName>> = {
  pending: "ellipse-outline",
  "in-progress": "play-circle",
  done: "checkmark-circle",
  dropped: "close-circle-outline",
};

function nextStepStatus(current: ThreadPlanStepStatus): ThreadPlanStepStatus {
  if (current === "pending") return "in-progress";
  if (current === "in-progress") return "done";
  return "pending";
}

export interface MobileThreadPlanState {
  readonly plan: ThreadPlan | null | undefined;
  readonly setOverride: (plan: ThreadPlan) => void;
  readonly reload: () => Promise<void>;
}

/**
 * Polls one thread's active ThreadPlan (`GET /api/plans`) so proposed-plan asks
 * inside `<WaitingAsks>` and approved-plan checklists outside `<WaitingAsks>`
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
    return read.status === "ready" ? read.projection.plan : null;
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
   * `<WaitingAsks>` while approved progress checklists sit outside the ask stack.
   */
  readonly phase?: "proposed" | "approved" | "all";
  /** Shared plan state from `useMobileThreadPlan` to avoid duplicate polling. */
  readonly state?: MobileThreadPlanState;
  readonly refreshIntervalMs?: number;
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * Displays a Work or Code thread's active ThreadPlan inline (`GET /api/plans`).
 * Proposed plans appear in the locked ask-card family with Approve / Withdraw
 * for Full host-person sessions; approved plans show a compact checklist where
 * step progress can be toggled.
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

  const plan = planState.plan;
  const phase = props.phase ?? "all";

  if (plan === undefined || plan === null || plan.status === "withdrawn") return null;
  if (phase === "proposed" && plan.status !== "proposed") return null;
  if (phase === "approved" && plan.status !== "approved") return null;

  const doneCount = plan.steps.filter((step) => step.status === "done").length;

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
      setNotice("Could not approve the plan.");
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
      setNotice("Could not withdraw the plan.");
    } finally {
      setBusy(false);
    }
  };

  const cycleStep = async (step: ThreadPlanStep) => {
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
        status: nextStepStatus(step.status),
      });
      if (result.status === "updated") {
        planState.setOverride(result.projection.plan);
        void planState.reload();
      } else {
        setNotice(result.message);
      }
    } catch {
      setNotice("Could not update that step.");
    } finally {
      setBusy(false);
    }
  };

  const stepTone = (status: ThreadPlanStepStatus): string =>
    status === "done"
      ? colors.success
      : status === "in-progress"
        ? colors.accent
        : colors.textTertiary;

  const stepList = (
    <View style={styles.steps}>
      {plan.steps.map((step) => {
        const interactive = props.canMutate && plan.status === "approved";
        return (
          <Pressable
            accessibilityLabel={`${step.status}, ${formatScreenshotSafeLabel(step.title)}`}
            accessibilityRole={interactive ? "button" : "text"}
            disabled={!interactive || busy}
            key={String(step.stepId)}
            onPress={() => void cycleStep(step)}
            style={styles.stepRow}
            testID={`mobile-thread-plan-step-${String(step.stepId)}`}
          >
            <Icon color={stepTone(step.status)} name={STEP_ICON[step.status]} size={16} />
            <View style={styles.stepTextWrap}>
              <Text
                style={[
                  styles.stepTitle,
                  {
                    color: step.status === "done" ? colors.textTertiary : colors.textPrimary,
                  },
                ]}
              >
                {formatScreenshotSafeLabel(step.title)}
              </Text>
              {step.rationale === undefined ? null : (
                <Text style={[styles.stepRationale, { color: colors.textSecondary }]}>
                  {formatScreenshotSafeLabel(step.rationale)}
                </Text>
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  if (plan.status === "proposed") {
    return (
      <AskSlot>
        <AskCard
          accessibilityLabel={`Proposed plan: ${formatScreenshotSafeLabel(plan.title)}`}
          testID="mobile-thread-plan-proposed"
        >
          <AskCardHead kind="question" label="Proposed plan" />
          <Text style={[styles.planTitle, { color: colors.textStrong }]}>
            {formatScreenshotSafeLabel(plan.title)}
          </Text>
          {stepList}
          {props.canMutate ? (
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void withdraw()}
                style={[
                  styles.secondaryBtn,
                  { borderColor: colors.hairlineStrong, opacity: busy ? 0.5 : 1 },
                ]}
                testID="mobile-thread-plan-withdraw"
              >
                <Text style={[styles.secondaryLabel, { color: colors.textSecondary }]}>
                  Withdraw
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void approve()}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: colors.proceedFill, opacity: busy ? 0.5 : 1 },
                ]}
                testID="mobile-thread-plan-approve"
              >
                <Text style={[styles.primaryLabel, { color: colors.proceedLabel }]}>
                  Approve plan
                </Text>
              </Pressable>
            </View>
          ) : null}
          {notice === undefined ? null : (
            <Text style={[styles.notice, { color: colors.textSecondary }]}>{notice}</Text>
          )}
        </AskCard>
      </AskSlot>
    );
  }

  return (
    <View
      style={[
        styles.approvedCard,
        { backgroundColor: colors.surfaceSolid, borderColor: colors.hairlineStrong },
      ]}
      testID="mobile-thread-plan-approved"
    >
      <View style={styles.approvedHead}>
        <Text numberOfLines={1} style={[styles.planTitle, { color: colors.textStrong }]}>
          {formatScreenshotSafeLabel(plan.title)}
        </Text>
        <Text style={[styles.progressMeta, { color: colors.textSecondary }]}>
          {String(doneCount)}/{String(plan.steps.length)} done
        </Text>
      </View>
      {stepList}
      {notice === undefined ? null : (
        <Text style={[styles.notice, { color: colors.textSecondary }]}>{notice}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  approvedCard: {
    marginHorizontal: space.md,
    marginVertical: space.xs,
    padding: space.md,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: space.sm,
  },
  approvedHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  planTitle: {
    flex: 1,
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "600",
  },
  progressMeta: {
    fontSize: typography.caption.fontSize,
    fontVariant: ["tabular-nums"],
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
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingTop: space.xs,
  },
  primaryBtn: {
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
  secondaryBtn: {
    minHeight: 44,
    flexGrow: 1,
    maxWidth: "100%",
    paddingHorizontal: space.md,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  notice: {
    fontSize: typography.caption.fontSize,
  },
});
