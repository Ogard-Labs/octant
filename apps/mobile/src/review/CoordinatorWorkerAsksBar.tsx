import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  mobileWaitingAskLine,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileWaitingAsk,
} from "@octant/client-runtime";
import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import { useTheme } from "../../design-system/theme";
import { radii, space, typography } from "../../design-system/tokens";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { CodeApprovalCards } from "../surfaces/CodeApprovalCards";
import { PendingQuestionCards } from "../surfaces/PendingQuestionCards";
import { WorkRequestCards } from "../surfaces/WorkRequestCards";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { t, tShared } from "../language/translate";

const PROTECTED_ASK_PATTERN =
  /\b(sign[- ]?in|credential|secret|password|token|keychain|browser)\b/iu;

/**
 * Protected credential, sign-in, or originating-worker-only asks stay on the
 * worker's own protected surface so secrets never enter coordinator views.
 */
export function isProtectedWorkerAsk(ask: MobileWaitingAsk | undefined): boolean {
  if (ask === undefined) return false;
  return PROTECTED_ASK_PATTERN.test(ask.label);
}

/**
 * Surfaces waiting child workers on a coordinator thread — presenting one
 * eligible waiting worker request at a time with inline answer controls
 * (reusing existing mobile approval and question cards via the worker's own
 * request and device identity, keeping the coordinator agent out of approvals),
 * plus a "Worker of …" jump strip on a worker thread.
 */
export function CoordinatorWorkerAsksBar(props: {
  readonly selected: MobileInboxRow;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  /** Authorized transport to answer worker requests inline; absent keeps open-worker links only. */
  readonly transport?: MobileRemoteTransport | undefined;
  readonly actsAsHostPerson?: boolean | undefined;
  readonly watchingOnly?: boolean | undefined;
  readonly offline?: boolean | undefined;
  readonly authenticator?: BiometricAuthenticator | undefined;
  /** Called when an inline worker request resolves so Inbox, Needs you, and rows stay in sync. */
  readonly onAnswered?: (() => void) | undefined;
}) {
  const { colors } = useTheme();
  const [showAllWorkers, setShowAllWorkers] = useState(false);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>();

  const parentCoordinator = useMemo(() => {
    if (props.selected.coordinatorThreadId === undefined) return undefined;
    return props.rows.find(
      (row) =>
        row.hostId === props.selected.hostId &&
        row.mode === props.selected.mode &&
        row.threadId === props.selected.coordinatorThreadId,
    );
  }, [props.rows, props.selected.coordinatorThreadId, props.selected.hostId, props.selected.mode]);

  const childWorkers = useMemo(() => {
    if (props.selected.coordinator !== true) return [];
    return props.rows.filter(
      (row) =>
        row.hostId === props.selected.hostId &&
        row.mode === props.selected.mode &&
        row.coordinatorThreadId === props.selected.threadId,
    );
  }, [
    props.rows,
    props.selected.coordinator,
    props.selected.hostId,
    props.selected.mode,
    props.selected.threadId,
  ]);

  const waitingWorkers = useMemo(
    () => childWorkers.filter((row) => row.waitingAsk !== undefined || row.live === "needs-input"),
    [childWorkers],
  );

  if (parentCoordinator !== undefined) {
    const parentTitle = formatScreenshotSafeLabel(parentCoordinator.title);
    return (
      <View
        style={[
          styles.strip,
          { backgroundColor: colors.surface, borderColor: colors.hairlineStrong },
        ]}
        testID="mobile-worker-of-strip"
      >
        <View style={styles.stripLead}>
          <Icon color={colors.textSecondary} name="layers-outline" size={14} />
          <Text numberOfLines={1} style={[styles.stripLabel, { color: colors.textSecondary }]}>
            {t`Worker of ${parentTitle}`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => props.onOpenThread(parentCoordinator)}
          style={[styles.jumpButton, { borderColor: colors.hairlineStrong }]}
          testID="mobile-worker-open-coordinator"
        >
          <Text style={[styles.jumpLabel, { color: colors.textPrimary }]}>
            {t("Open coordinator")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (childWorkers.length === 0) return null;

  const activeIndex = Math.max(
    0,
    selectedWorkerId === undefined
      ? 0
      : waitingWorkers.findIndex((worker) => worker.threadId === selectedWorkerId),
  );
  const activeWaitingWorker = waitingWorkers[activeIndex] ?? waitingWorkers[0];
  const stepWorker = (delta: -1 | 1) => {
    if (waitingWorkers.length < 2) return;
    const nextIndex = (activeIndex + delta + waitingWorkers.length) % waitingWorkers.length;
    const next = waitingWorkers[nextIndex];
    if (next !== undefined) setSelectedWorkerId(next.threadId);
  };

  const renderWorkerRow = (worker: MobileInboxRow, inline: boolean) => {
    const workerTitle = formatScreenshotSafeLabel(worker.title);
    const protectedAsk = isProtectedWorkerAsk(worker.waitingAsk);
    const detail =
      worker.waitingAsk !== undefined
        ? protectedAsk
          ? tShared(worker.waitingAsk.label)
          : tShared(mobileWaitingAskLine(worker.waitingAsk))
        : tShared(
            WORKER_STATE_PRESENTATION[
              worker.live === "needs-input"
                ? "needs-you"
                : worker.live === "working"
                  ? "working"
                  : worker.completedAt !== undefined
                    ? "settled"
                    : "idle"
            ].label,
          );

    const canInline =
      inline &&
      props.transport !== undefined &&
      (worker.waitingAsk !== undefined || worker.live === "needs-input");

    return (
      <View
        key={worker.threadId}
        style={[styles.workerBlock, { borderTopColor: colors.hairline }]}
        testID={`mobile-coordinator-worker-row-${worker.threadId}`}
      >
        <View style={styles.workerRow}>
          <View style={styles.workerBody}>
            <Text numberOfLines={1} style={[styles.workerTitle, { color: colors.textPrimary }]}>
              {workerTitle}
            </Text>
            <Text
              numberOfLines={2}
              style={[
                styles.workerDetail,
                {
                  color:
                    worker.waitingAsk !== undefined || worker.live === "needs-input"
                      ? colors.warning
                      : colors.textSecondary,
                },
              ]}
            >
              {tShared(detail)}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={t`Open worker ${workerTitle}`}
            accessibilityRole="button"
            onPress={() => props.onOpenThread(worker)}
            style={[styles.jumpButton, { borderColor: colors.hairlineStrong }]}
            testID={`mobile-coordinator-open-worker-${worker.threadId}`}
          >
            <Text style={[styles.jumpLabel, { color: colors.textPrimary }]}>
              {t("Open worker")}
            </Text>
          </Pressable>
        </View>
        {!canInline ? null : props.offline === true ? (
          <Text
            style={[styles.noticeText, { color: colors.textSecondary }]}
            testID={`mobile-coordinator-worker-offline-${worker.threadId}`}
          >
            {t("Reconnect to answer this worker's request.")}
          </Text>
        ) : protectedAsk ? (
          <Text
            style={[styles.noticeText, { color: colors.textSecondary }]}
            testID={`mobile-coordinator-worker-protected-${worker.threadId}`}
          >
            {t("Open this worker to answer this protected request safely.")}
          </Text>
        ) : (
          <View
            style={styles.inlineCards}
            testID={`mobile-coordinator-worker-inline-${worker.threadId}`}
          >
            {props.watchingOnly === true ? (
              <Text
                style={[styles.noticeText, { color: colors.textSecondary }]}
                testID={`mobile-coordinator-worker-readonly-${worker.threadId}`}
              >
                {t(
                  "Read-only access on this device. Open the worker or use an authorized device to answer.",
                )}
              </Text>
            ) : null}
            {worker.mode === THREAD_ROUTE.checkout && props.transport !== undefined ? (
              <>
                <CodeApprovalCards
                  actsAsHostPerson={props.actsAsHostPerson === true}
                  {...(props.authenticator === undefined
                    ? {}
                    : { authenticator: props.authenticator })}
                  key={`coord-approvals:${worker.hostId}:${worker.threadId}`}
                  {...(props.onAnswered === undefined ? {} : { onSettled: props.onAnswered })}
                  threadId={worker.threadId}
                  transport={props.transport}
                  watchingOnly={props.watchingOnly === true}
                />
                <PendingQuestionCards
                  key={`coord-questions:${worker.hostId}:${worker.threadId}`}
                  mode={THREAD_ROUTE.checkout}
                  {...(props.onAnswered === undefined ? {} : { onSettled: props.onAnswered })}
                  threadId={worker.threadId}
                  transport={props.transport}
                  watchingOnly={props.watchingOnly === true}
                />
              </>
            ) : worker.mode === THREAD_ROUTE.folder &&
              worker.projectId !== undefined &&
              props.transport !== undefined ? (
              <WorkRequestCards
                {...(props.authenticator === undefined
                  ? {}
                  : { authenticator: props.authenticator })}
                key={`coord-work-requests:${worker.hostId}:${worker.threadId}`}
                {...(props.onAnswered === undefined ? {} : { onSettled: props.onAnswered })}
                projectId={worker.projectId}
                threadId={worker.threadId}
                transport={props.transport}
                watchingOnly={props.watchingOnly === true}
              />
            ) : null}
          </View>
        )}
      </View>
    );
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surfaceElevatedSolid, borderColor: colors.hairlineStrong },
      ]}
      testID="mobile-coordinator-workers-bar"
    >
      <View style={styles.header}>
        <View style={styles.stripLead}>
          <Icon color={colors.textSecondary} name="people-outline" size={14} />
          <Text style={[styles.headerText, { color: colors.textSecondary }]}>
            {waitingWorkers.length > 0
              ? waitingWorkers.length === 1
                ? t`${String(waitingWorkers.length)} worker waiting · ${String(childWorkers.length)} total`
                : t`${String(waitingWorkers.length)} workers waiting · ${String(childWorkers.length)} total`
              : `${String(childWorkers.length)} ${childWorkers.length === 1 ? "worker" : "workers"}`}
          </Text>
        </View>
        <View style={styles.headerControls}>
          {!showAllWorkers && waitingWorkers.length > 1 ? (
            <View style={styles.pager} testID="mobile-coordinator-ask-pager">
              <Pressable
                accessibilityLabel={t("Previous")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => stepWorker(-1)}
                style={[styles.pagerButton, { borderColor: colors.hairlineStrong }]}
                testID="mobile-coordinator-ask-prev"
              >
                <Icon color={colors.textPrimary} name="chevron-back" size={14} />
              </Pressable>
              <Text
                style={[styles.pagerCount, { color: colors.textSecondary }]}
                testID="mobile-coordinator-ask-position"
              >
                {t`${String(activeIndex + 1)} of ${String(waitingWorkers.length)}`}
              </Text>
              <Pressable
                accessibilityLabel={t("Next")}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => stepWorker(1)}
                style={[styles.pagerButton, { borderColor: colors.hairlineStrong }]}
                testID="mobile-coordinator-ask-next"
              >
                <Icon color={colors.textPrimary} name="chevron-forward" size={14} />
              </Pressable>
            </View>
          ) : null}
          {childWorkers.length > waitingWorkers.length || waitingWorkers.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setShowAllWorkers((value) => !value)}
              testID="mobile-coordinator-workers-toggle"
            >
              <Text style={[styles.toggleText, { color: colors.accent }]}>
                {showAllWorkers
                  ? waitingWorkers.length > 0
                    ? t("Waiting only")
                    : t("Hide")
                  : t("Show all")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {showAllWorkers
        ? childWorkers.map((worker) => renderWorkerRow(worker, false))
        : activeWaitingWorker === undefined
          ? null
          : renderWorkerRow(activeWaitingWorker, true)}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  stripLead: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  stripLabel: {
    flexShrink: 1,
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
  headerControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  headerText: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
  pager: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  pagerButton: {
    minWidth: 28,
    minHeight: 28,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  pagerCount: {
    fontSize: typography.caption.fontSize,
    fontVariant: ["tabular-nums"],
  },
  toggleText: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  workerBlock: {
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: space.xs,
  },
  workerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  workerBody: {
    flex: 1,
    gap: 2,
  },
  workerTitle: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  workerDetail: {
    fontSize: typography.caption.fontSize,
    lineHeight: 17,
  },
  noticeText: {
    fontSize: typography.caption.fontSize,
    lineHeight: 17,
  },
  inlineCards: {
    gap: space.xs,
  },
  jumpButton: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  jumpLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
});
